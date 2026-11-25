import * as THREE from 'three';

export class CarPhysics {
  constructor() {
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.steerAngle = 0;
    this.speed = 0;
    this.wheelSpin = 0;

    this.isDrifting = false;
    this.driftCharge = 0;
    this.boostTimer = 0;
    this.offTrack = false;

    // Lap state
    this.lap = 1;
    this.lapTime = 0;
    this.bestLapTime = null;
    this.lastSector = 0;
    this.visitedSectors = new Set([0]);
  }

  reset(trackData) {
    this.position.copy(trackData.startPosition);
    this.velocity.set(0, 0, 0);
    this.yaw = trackData.startYaw;
    this.steerAngle = 0;
    this.speed = 0;
    this.isDrifting = false;
    this.driftCharge = 0;
    this.boostTimer = 0;
    this.offTrack = false;

    this.lap = 1;
    this.lapTime = 0;
    this.lastSector = 0;
    this.visitedSectors = new Set([0]);
  }

  /**
   * Finds the closest pre-sampled point on the track spline.
   */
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

  update(dt, input, trackData) {
    const clampedDt = Math.min(dt, 0.05);
    this.lapTime += clampedDt;

    if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - clampedDt);
    }

    // Forward & Right vectors (+Z is forward when yaw=0)
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const rx = -Math.cos(this.yaw);
    const rz = Math.sin(this.yaw);

    const forwardSpeed = this.velocity.x * fx + this.velocity.z * fz;
    const lateralSpeed = this.velocity.x * rx + this.velocity.z * rz;

    // Steering input (+1 = left, -1 = right)
    const targetSteer = input.steer * 0.52;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, clampedDt * 12);

    // Drift state
    const canDrift = Math.abs(forwardSpeed) > 8 && (Math.abs(input.steer) > 0.1 || this.isDrifting);
    const wantsDrift = input.drift && canDrift;

    if (wantsDrift) {
      this.isDrifting = true;
      const slipFactor = Math.min(1.5, Math.abs(lateralSpeed) / 10 + Math.abs(input.steer) * 0.5);
      this.driftCharge += clampedDt * slipFactor;
    } else {
      if (this.isDrifting && this.driftCharge >= 0.75) {
        this.boostTimer = 1.0;
      }
      this.isDrifting = false;
      this.driftCharge = 0;
    }

    // Acceleration / Braking
    const maxSpeed = this.boostTimer > 0 ? 58 : 46;
    const accelForce = this.boostTimer > 0 ? 48 : 30;
    const reverseForce = 22;

    let longAccel = 0;
    if (input.throttle > 0) {
      longAccel = accelForce * (1 - Math.max(0, forwardSpeed) / (maxSpeed * 1.15));
    } else if (input.throttle < 0) {
      if (forwardSpeed > 1) {
        longAccel = -42; // Braking
      } else {
        longAccel = -reverseForce * (1 - Math.max(0, -forwardSpeed) / 18);
      }
    }

    // Apply longitudinal acceleration
    this.velocity.x += fx * longAccel * clampedDt;
    this.velocity.z += fz * longAccel * clampedDt;

    // Turning
    const speedFactor = Math.min(1, Math.abs(forwardSpeed) / 10);
    const reverseSign = forwardSpeed >= -0.5 ? 1 : -1;
    const baseTurnRate = this.isDrifting ? 2.45 : 1.75;
    this.yaw += input.steer * baseTurnRate * speedFactor * reverseSign * clampedDt;

    // Lateral grip (lower while drifting so the car slides)
    const lateralGrip = this.isDrifting ? 2.1 : 9.5;
    const newRx = -Math.cos(this.yaw);
    const newRz = Math.sin(this.yaw);
    const curLateral = this.velocity.x * newRx + this.velocity.z * newRz;
    const lateralDamp = Math.min(1, lateralGrip * clampedDt);
    this.velocity.x -= newRx * curLateral * lateralDamp;
    this.velocity.z -= newRz * curLateral * lateralDamp;

    // Rolling / off-track drag
    const drag = this.offTrack ? 2.6 : (this.isDrifting ? 0.45 : 0.35);
    const dragFactor = Math.max(0, 1 - drag * clampedDt);
    this.velocity.x *= dragFactor;
    this.velocity.z *= dragFactor;

    // Integrate position
    this.position.x += this.velocity.x * clampedDt;
    this.position.z += this.velocity.z * clampedDt;

    // Track surface, off-track, guardrail & lap progress
    if (trackData && trackData.samples.length > 0) {
      const closest = this.findClosestSample(trackData.samples);
      const sample = closest.sample;
      const halfWidth = trackData.trackWidth * 0.5;

      // Smoothly follow road or terrain elevation
      const targetY =
        closest.distance <= halfWidth + 1.0
          ? sample.point.y
          : trackData.getTerrainHeight
            ? trackData.getTerrainHeight(this.position.x, this.position.z)
            : sample.point.y;
      this.position.y += (targetY - this.position.y) * Math.min(1, clampedDt * 12);

      this.offTrack = closest.distance > halfWidth;

      // Soft guardrail boundary
      const barrierDist = halfWidth + 3.0;
      if (closest.distance > barrierDist) {
        const pushX = sample.point.x - this.position.x;
        const pushZ = sample.point.z - this.position.z;
        const len = Math.hypot(pushX, pushZ) || 1;
        const nx = pushX / len;
        const nz = pushZ / len;

        this.position.x = sample.point.x - nx * barrierDist;
        this.position.z = sample.point.z - nz * barrierDist;

        // Reflect outward velocity component
        const vDotN = this.velocity.x * nx + this.velocity.z * nz;
        if (vDotN < 0) {
          this.velocity.x -= 1.3 * vDotN * nx;
          this.velocity.z -= 1.3 * vDotN * nz;
          this.velocity.multiplyScalar(0.8);
        }
      }

      // Lap & checkpoint tracking (4 sectors)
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

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.wheelSpin += (forwardSpeed / 0.36) * clampedDt;
  }
}

