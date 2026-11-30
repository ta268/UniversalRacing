import * as THREE from 'three';

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const DRIVETRAIN_EFFICIENCY = 0.88;
const WHEELBASE = 2.7;
const CG_HEIGHT = 0.52;

export const DEFAULT_SPECS = {
  drivetrain: 'FR', // 'FF' | 'FR' | 'MR' | 'RR' | 'AWD'
  engineLayout: 'Front', // 'Front' | 'Mid' | 'Rear'
  mass: 1320,
  frontWeightBias: 0.53,
  awdFrontSplit: 0.35,
  wheelRadius: 0.34,
  maxTorque: 390,
  idleRpm: 900,
  peakTorqueRpm: 5200,
  redlineRpm: 7800,
  engineBraking: 0.32,
  finalDrive: 3.9,
  gearRatios: [3.5, 2.35, 1.68, 1.28, 1.0, 0.82],
  reverseRatio: 3.2,
  shiftMode: 'AT', // 'AT' | 'MT'
  tireGrip: 1.25,
  frontGripBias: 1.0,
  suspensionStiffness: 1.0,
  brakeForce: 14500,
  brakeBias: 0.62,
  maxSteerAngle: 32,
  dragCoeff: 0.31,
  frontalArea: 2.1,
  frontDownforce: 0.25,
  rearDownforce: 0.42
};

/**
 * Evaluates engine torque (N·m) at a given RPM using a smooth powerband curve.
 */
export function computeTorqueAtRpm(specs, rpm) {
  const idle = specs.idleRpm || 900;
  const peak = specs.peakTorqueRpm || 5000;
  const redline = specs.redlineRpm || 7800;
  const maxT = specs.maxTorque || 350;

  if (rpm > redline + 150) return 0; // Rev limiter cut

  if (rpm <= peak) {
    const t = Math.max(0, Math.min(1, (rpm - idle) / Math.max(500, peak - idle)));
    // Smooth rise from 62% to 100% torque
    const factor = 0.62 + 0.38 * Math.sin(t * Math.PI * 0.5);
    return maxT * factor;
  }

  const t = Math.max(0, Math.min(1, (rpm - peak) / Math.max(500, redline - peak)));
  // Gentle taper from 100% down to 78% at redline
  const factor = 1.0 - 0.22 * (t * t);
  return maxT * factor;
}

/**
 * Converts torque (N·m) and RPM to metric horsepower (PS).
 */
export function computePowerPs(torqueNm, rpm) {
  return (torqueNm * rpm) / 7023.5;
}

/**
 * Computes peak horsepower (PS) and the RPM at which it occurs for UI display.
 */
export function computePeakPowerPs(specs) {
  const idle = specs.idleRpm || 900;
  const redline = specs.redlineRpm || 7800;
  let peakPs = 0;
  let peakRpm = idle;
  for (let rpm = idle; rpm <= redline; rpm += 100) {
    const ps = computePowerPs(computeTorqueAtRpm(specs, rpm), rpm);
    if (ps > peakPs) {
      peakPs = ps;
      peakRpm = rpm;
    }
  }
  return { peakPs: Math.round(peakPs), peakRpm };
}

export class CarPhysics {
  constructor(initialSpecs = DEFAULT_SPECS) {
    this.specs = { ...DEFAULT_SPECS, ...initialSpecs, gearRatios: [...(initialSpecs.gearRatios || DEFAULT_SPECS.gearRatios)] };

    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.speed = 0;
    this.wheelSpin = 0;

    // Powertrain telemetry
    this.gear = 1; // -1 = R, 1..N = forward gears
    this.rpm = this.specs.idleRpm;
    this.currentTorque = 0;
    this.currentPowerPs = 0;
    this.shiftTimer = 0;
    this.throttleInput = 0;
    this.brakeInput = 0;

    // Aero & Tire telemetry
    this.downforceN = 0;
    this.dragN = 0;
    this.frontSlip = 0;
    this.rearSlip = 0;
    this.isSliding = false;
    this.offTrack = false;

    // Visual body dynamics
    this.longAccel = 0;
    this.latAccel = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;

    // Lap state
    this.lap = 1;
    this.lapTime = 0;
    this.bestLapTime = null;
    this.lastSector = 0;
    this.visitedSectors = new Set([0]);
  }

  applySpecs(newSpecs) {
    this.specs = {
      ...DEFAULT_SPECS,
      ...newSpecs,
      gearRatios: [...(newSpecs.gearRatios || DEFAULT_SPECS.gearRatios)]
    };
    const maxGear = this.specs.gearRatios.length;
    if (this.gear > maxGear) this.gear = maxGear;
    this.rpm = Math.max(this.specs.idleRpm, Math.min(this.specs.redlineRpm, this.rpm));
  }

  shiftUp() {
    if (this.specs.shiftMode !== 'MT') return;
    const maxGear = this.specs.gearRatios.length;
    if (this.gear === -1) {
      this.gear = 0; // R -> N
      this.shiftTimer = 0.08;
    } else if (this.gear === 0) {
      this.gear = 1; // N -> 1
      this.shiftTimer = 0.08;
    } else if (this.gear < maxGear) {
      this.gear += 1;
      this.shiftTimer = 0.1;
    }
  }

  shiftDown() {
    if (this.specs.shiftMode !== 'MT') return;
    if (this.gear > 1) {
      this.gear -= 1;
      this.shiftTimer = 0.1;
    } else if (this.gear === 1) {
      this.gear = 0; // 1 -> N
      this.shiftTimer = 0.08;
    } else if (this.gear === 0 && this.speed < 5) {
      this.gear = -1; // N -> R (low speed only)
      this.shiftTimer = 0.08;
    }
  }

  reset(trackData) {
    this.position.copy(trackData.startPosition);
    this.velocity.set(0, 0, 0);
    this.yaw = trackData.startYaw;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.speed = 0;
    this.gear = 1;
    this.rpm = this.specs.idleRpm;
    this.currentTorque = 0;
    this.currentPowerPs = 0;
    this.shiftTimer = 0;
    this.downforceN = 0;
    this.dragN = 0;
    this.frontSlip = 0;
    this.rearSlip = 0;
    this.isSliding = false;
    this.offTrack = false;
    this.longAccel = 0;
    this.latAccel = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;

    this.lap = 1;
    this.lapTime = 0;
    this.lastSector = 0;
    this.visitedSectors = new Set([0]);
  }

  findClosestSample(samples) {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    const px = this.position.x;
    const pz = this.position.z;

    for (let i = 0; i < samples.length; i++) {
      const p = samples[i].point;
      const dx = px - p.x;
      const dz = pz - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    return {
      index: bestIdx,
      sample: samples[bestIdx],
      distance: Math.sqrt(bestDistSq)
    };
  }

  getDriveSplit() {
    const dt = this.specs.drivetrain;
    if (dt === 'FF') return { front: 1.0, rear: 0.0 };
    if (dt === 'AWD') {
      const f = Math.max(0.05, Math.min(0.95, this.specs.awdFrontSplit ?? 0.35));
      return { front: f, rear: 1 - f };
    }
    // FR, MR, RR
    return { front: 0.0, rear: 1.0 };
  }

  getActiveGearRatio() {
    if (this.gear === 0) return 0; // Neutral
    if (this.gear === -1) return -(this.specs.reverseRatio || 3.2);
    const idx = Math.max(0, Math.min(this.specs.gearRatios.length - 1, this.gear - 1));
    return this.specs.gearRatios[idx];
  }

  update(dt, input, trackData) {
    const clampedDt = Math.min(dt, 0.05);
    this.lapTime += clampedDt;

    if (this.shiftTimer > 0) {
      this.shiftTimer = Math.max(0, this.shiftTimer - clampedDt);
    }

    const s = this.specs;
    const substeps = 4;
    const subDt = clampedDt / substeps;

    // Speed-sensitive steering angle & turn-in rate for high-speed stability
    const maxSteerRad = THREE.MathUtils.degToRad(s.maxSteerAngle || 32);
    const speedSteerScale = 1 / (1 + Math.pow(this.speed / 17, 1.85));
    const effectiveScale = Math.max(0.065, speedSteerScale);
    const targetSteer = input.steer * maxSteerRad * effectiveScale;

    const isCounterSteering =
      Math.abs(input.steer) > 0.01 &&
      Math.abs(this.yawRate) > 0.25 &&
      Math.sign(input.steer) !== Math.sign(this.yawRate);

    const steerSpeed =
      Math.abs(input.steer) > 0.01
        ? isCounterSteering
          ? 9.0
          : 3.0 + 5.5 * speedSteerScale
        : 11.0;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, clampedDt * steerSpeed);

    // Determine throttle & brake pedals based on gear & direction
    const fx0 = Math.sin(this.yaw);
    const fz0 = Math.cos(this.yaw);
    const vLongInit = this.velocity.x * fx0 + this.velocity.z * fz0;

    let throttlePedal = 0;
    let brakePedal = 0;

    if (s.shiftMode === 'AT') {
      if (input.throttle > 0) {
        if (this.gear === -1 && vLongInit < -0.5) {
          brakePedal = 1;
        } else {
          if (this.gear <= 0) this.gear = 1;
          throttlePedal = input.throttle;
        }
      } else if (input.throttle < 0) {
        if (vLongInit > 1.2 && this.gear > 0) {
          brakePedal = -input.throttle;
        } else {
          this.gear = -1;
          throttlePedal = -input.throttle;
        }
      }
    } else {
      // MT mode: W = throttle, S = brake
      throttlePedal = Math.max(0, input.throttle);
      brakePedal = Math.max(0, -input.throttle);
    }

    this.throttleInput = throttlePedal;
    this.brakeInput = Math.min(1, brakePedal + (input.handbrake ? 0.85 : 0));

    // Automatic transmission shifting
    if (s.shiftMode === 'AT' && this.gear > 0 && this.shiftTimer <= 0) {
      const maxGear = s.gearRatios.length;
      if (this.rpm >= s.redlineRpm * 0.93 && this.gear < maxGear && throttlePedal > 0.1) {
        this.gear += 1;
        this.shiftTimer = 0.12;
      } else if (this.rpm <= s.redlineRpm * 0.42 && this.gear > 1) {
        // Only downshift if target gear won't immediately over-rev
        const lowerRatio = s.gearRatios[this.gear - 2];
        const curRatio = s.gearRatios[this.gear - 1];
        const projectedRpm = this.rpm * (lowerRatio / curRatio);
        if (projectedRpm < s.redlineRpm * 0.86) {
          this.gear -= 1;
          this.shiftTimer = 0.12;
        }
      }
    }

    const driveSplit = this.getDriveSplit();
    const gearRatio = this.getActiveGearRatio();
    const totalRatio = Math.abs(gearRatio) * s.finalDrive;

    // CG geometry from frontWeightBias (heavy front -> CG closer to front axle)
    const frontBias = Math.max(0.32, Math.min(0.7, s.frontWeightBias));
    const a = WHEELBASE * (1 - frontBias); // CG to front axle
    const b = WHEELBASE * frontBias;       // CG to rear axle

    // Rotational inertia around vertical axis (MR is more agile than FR/FF)
    const layoutInertiaFactor =
      s.engineLayout === 'Mid' ? 0.88 : s.engineLayout === 'Rear' ? 1.08 : 1.0;
    const Iz = s.mass * (a * b + 1.15) * layoutInertiaFactor;

    let finalFrontSlip = 0;
    let finalRearSlip = 0;
    let accumLongAccel = 0;
    let accumLatAccel = 0;

    for (let step = 0; step < substeps; step++) {
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const lx = Math.cos(this.yaw);
      const lz = -Math.sin(this.yaw);

      const vLong = this.velocity.x * fx + this.velocity.z * fz;
      const vLat = this.velocity.x * lx + this.velocity.z * lz;
      const speedSq = vLong * vLong + vLat * vLat;
      const speed = Math.sqrt(speedSq);

      // Engine RPM: free-rev in Neutral, or coupled to wheels with launch slip
      const activeThrottle = this.shiftTimer > 0 ? 0 : throttlePedal;
      const isNeutral = this.gear === 0;
      if (isNeutral) {
        const revRate = activeThrottle > 0.01 ? 9500 * activeThrottle : -4200;
        this.rpm = Math.max(
          s.idleRpm,
          Math.min(s.redlineRpm + 150, this.rpm + revRate * subDt)
        );
      } else {
        const wheelRpm = (Math.abs(vLong) / (2 * Math.PI * s.wheelRadius)) * 60;
        const coupledRpm = wheelRpm * totalRatio;
        const launchRpm = s.idleRpm + throttlePedal * (s.peakTorqueRpm * 0.55);
        const targetRpm = Math.max(
          s.idleRpm,
          Math.min(s.redlineRpm + 200, Math.max(coupledRpm, launchRpm * Math.max(0, 1 - speed / 7)))
        );
        this.rpm += (targetRpm - this.rpm) * Math.min(1, subDt * 18);
      }

      // Engine torque & wheel drive force
      const rawTorque = computeTorqueAtRpm(s, this.rpm);
      const netEngineTorque =
        activeThrottle > 0.01
          ? rawTorque * activeThrottle
          : -s.maxTorque * (s.engineBraking || 0.3) * Math.max(0, (this.rpm - s.idleRpm) / s.redlineRpm);

      this.currentTorque = Math.max(0, rawTorque * activeThrottle);
      this.currentPowerPs = computePowerPs(this.currentTorque, this.rpm);

      const wheelTorque = isNeutral ? 0 : netEngineTorque * gearRatio * s.finalDrive * DRIVETRAIN_EFFICIENCY;
      const totalDriveForce = wheelTorque / s.wheelRadius;

      // Aerodynamics: Drag & Front/Rear Downforce
      const dynPressure = 0.5 * AIR_DENSITY * speedSq * s.frontalArea;
      const aeroDrag = dynPressure * s.dragCoeff;
      const frontDf = dynPressure * s.frontDownforce;
      const rearDf = dynPressure * s.rearDownforce;
      this.dragN = aeroDrag;
      this.downforceN = frontDf + rearDf;

      // Dynamic normal loads with longitudinal weight transfer
      const stiffFactor = 1 / Math.max(0.6, Math.min(1.6, s.suspensionStiffness || 1.0));
      const weightTransfer = (s.mass * this.longAccel * (CG_HEIGHT / WHEELBASE)) * (0.75 + 0.25 * stiffFactor);
      const Nf = Math.max(600, s.mass * GRAVITY * frontBias - weightTransfer + frontDf);
      const Nr = Math.max(600, s.mass * GRAVITY * (1 - frontBias) + weightTransfer + rearDf);

      // Tire grip limits (off-track reduces grip significantly)
      const surfaceGripMult = this.offTrack ? 0.58 : 1.0;
      const muFront = s.tireGrip * (s.frontGripBias || 1.0) * surfaceGripMult;
      const muRear = s.tireGrip * (2.0 - (s.frontGripBias || 1.0)) * surfaceGripMult;

      const FmaxF = muFront * Nf;
      const FmaxR = muRear * Nr * (input.handbrake ? 0.38 : 1.0);

      // Longitudinal forces per axle (drive + brake)
      const brakeDir = Math.abs(vLong) > 0.2 ? -Math.sign(vLong) : 0;
      const fBrakeF = brakeDir * brakePedal * s.brakeForce * s.brakeBias;
      const fBrakeR = brakeDir * brakePedal * s.brakeForce * (1 - s.brakeBias);
      const fHandbrakeR = input.handbrake ? brakeDir * s.brakeForce * 0.75 : 0;

      let fLongF = totalDriveForce * driveSplit.front + fBrakeF;
      let fLongR = totalDriveForce * driveSplit.rear + fBrakeR + fHandbrakeR;

      // Lateral slip angles & cornering forces (Pacejka-like saturation)
      const cornerStiffness = 5.2 + (s.suspensionStiffness || 1.0) * 1.4;
      let fLatF = 0;
      let fLatR = 0;

      if (speed > 0.35) {
        const vLatF = vLat + this.yawRate * a;
        const vLatR = vLat - this.yawRate * b;
        const effectiveSteer = vLong >= -0.2 ? this.steerAngle : -this.steerAngle;

        const alphaF = Math.atan2(vLatF, Math.abs(vLong) + 0.8) - effectiveSteer;
        const alphaR = Math.atan2(vLatR, Math.abs(vLong) + 0.8);

        fLatF = -FmaxF * Math.tanh(cornerStiffness * alphaF);
        fLatR = -FmaxR * Math.tanh(cornerStiffness * alphaR);

        // Friction circle clamping (naturally creates FF understeer & FR power-oversteer!)
        const magF = Math.hypot(fLongF, fLatF);
        if (magF > FmaxF && magF > 0) {
          const scale = FmaxF / magF;
          fLongF *= scale;
          fLatF *= scale;
          finalFrontSlip = Math.max(finalFrontSlip, (magF - FmaxF) / FmaxF);
        }

        const magR = Math.hypot(fLongR, fLatR);
        if (magR > FmaxR && magR > 0) {
          const scale = FmaxR / magR;
          fLongR *= scale;
          fLatR *= scale;
          finalRearSlip = Math.max(finalRearSlip, (magR - FmaxR) / FmaxR);
        }

        if (Math.abs(alphaR) > 0.16 && speed > 8) {
          finalRearSlip = Math.max(finalRearSlip, Math.min(1, (Math.abs(alphaR) - 0.16) * 2.5));
        }
      } else {
        // Clamp drive force at standstill & damp jitter
        fLongF = Math.max(-FmaxF, Math.min(FmaxF, fLongF));
        fLongR = Math.max(-FmaxR, Math.min(FmaxR, fLongR));
        this.yawRate *= Math.max(0, 1 - 12 * subDt);
      }

      // Rolling resistance + Aerodynamic drag
      const rollingCoeff = this.offTrack ? 0.085 : 0.015;
      const rollingForce = rollingCoeff * (Nf + Nr);
      const totalResistLong =
        speed > 0.05 ? -(aeroDrag + rollingForce) * (vLong / speed) : 0;
      const totalResistLat =
        speed > 0.05 ? -(aeroDrag + rollingForce) * (vLat / speed) : 0;

      // Project front tire forces through steer angle
      const cosD = Math.cos(this.steerAngle);
      const sinD = Math.sin(this.steerAngle);
      const fLongFCar = fLongF * cosD - fLatF * sinD;
      const fLatFCar = fLongF * sinD + fLatF * cosD;

      const netFLong = fLongFCar + fLongR + totalResistLong;
      const netFLat = fLatFCar + fLatR + totalResistLat;
      const yawTorque = a * fLatFCar - b * fLatR;

      const aLong = netFLong / s.mass;
      const aLat = netFLat / s.mass;
      accumLongAccel += aLong / substeps;
      accumLatAccel += aLat / substeps;

      // Integrate local velocities back to world space
      let nextVLong = vLong + aLong * subDt;
      let nextVLat = vLat + aLat * subDt;

      // Prevent brake creep through zero
      if (brakePedal > 0.1 && activeThrottle < 0.05 && Math.sign(nextVLong) !== Math.sign(vLong) && Math.abs(vLong) < 1.5) {
        nextVLong = 0;
      }
      if (speed < 0.25 && activeThrottle < 0.05) {
        nextVLong *= 0.85;
        nextVLat *= 0.85;
      }

      this.velocity.x = fx * nextVLong + lx * nextVLat;
      this.velocity.z = fz * nextVLong + lz * nextVLat;

      this.yawRate += (yawTorque / Iz) * subDt;
      // Mild aerodynamic yaw damping
      this.yawRate *= Math.max(0, 1 - 0.35 * subDt);
      this.yaw += this.yawRate * subDt;

      this.position.x += this.velocity.x * subDt;
      this.position.z += this.velocity.z * subDt;
    }

    this.longAccel += (accumLongAccel - this.longAccel) * Math.min(1, clampedDt * 10);
    this.latAccel += (accumLatAccel - this.latAccel) * Math.min(1, clampedDt * 10);

    // Visual body pitch & roll (stiffer suspension = less roll/pitch)
    const suspInv = 1 / Math.max(0.5, s.suspensionStiffness || 1.0);
    const targetPitch = Math.max(-0.07, Math.min(0.07, -this.longAccel * 0.0038 * suspInv));
    const targetRoll = Math.max(-0.09, Math.min(0.09, this.latAccel * 0.0045 * suspInv));
    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, clampedDt * 10);
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, clampedDt * 10);

    this.frontSlip = finalFrontSlip;
    this.rearSlip = finalRearSlip;
    this.isSliding = (finalRearSlip > 0.12 || finalFrontSlip > 0.25) && this.speed > 7;

    // Track elevation, off-track detection, guardrail & lap timing
    if (trackData && trackData.samples.length > 0) {
      const closest = this.findClosestSample(trackData.samples);
      const sample = closest.sample;
      const halfWidth = trackData.trackWidth * 0.5;

      const targetY =
        closest.distance <= halfWidth + 1.0
          ? sample.point.y
          : trackData.getTerrainHeight
            ? trackData.getTerrainHeight(this.position.x, this.position.z)
            : sample.point.y;
      this.position.y += (targetY - this.position.y) * Math.min(1, clampedDt * 12);

      this.offTrack = closest.distance > halfWidth;

      const barrierDist = halfWidth + 3.5;
      if (closest.distance > barrierDist) {
        const pushX = sample.point.x - this.position.x;
        const pushZ = sample.point.z - this.position.z;
        const len = Math.hypot(pushX, pushZ) || 1;
        const nx = pushX / len;
        const nz = pushZ / len;

        this.position.x = sample.point.x - nx * barrierDist;
        this.position.z = sample.point.z - nz * barrierDist;

        const vDotN = this.velocity.x * nx + this.velocity.z * nz;
        if (vDotN < 0) {
          this.velocity.x -= 1.25 * vDotN * nx;
          this.velocity.z -= 1.25 * vDotN * nz;
          this.velocity.multiplyScalar(0.75);
          this.yawRate *= 0.5;
        }
      }

      if (trackData.closed) {
        const sector = Math.min(3, Math.floor(sample.t * 4));
        if (sector !== this.lastSector) {
          if (this.lastSector === 3 && sector === 0 && this.visitedSectors.size === 4) {
            if (this.bestLapTime === null || this.lapTime < this.bestLapTime) {
              this.bestLapTime = this.lapTime;
            }
            this.lap += 1;
            this.lapTime = 0;
            this.visitedSectors = new Set([0]);
          } else {
            this.visitedSectors.add(sector);
          }
          this.lastSector = sector;
        }
      }
    }

    const fxEnd = Math.sin(this.yaw);
    const fzEnd = Math.cos(this.yaw);
    const forwardSpeed = this.velocity.x * fxEnd + this.velocity.z * fzEnd;
    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.wheelSpin += (forwardSpeed / s.wheelRadius) * clampedDt;
  }
}
