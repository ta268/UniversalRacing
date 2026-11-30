import { computePeakPowerPs } from './physics.js';

const STORAGE_KEY = 'universalRacing_garage_v1';

const TABS = [
  { id: 'engine', label: 'エンジン' },
  { id: 'drivetrain', label: '駆動・車体' },
  { id: 'transmission', label: 'ミッション' },
  { id: 'suspension', label: '足回り・ブレーキ' },
  { id: 'aero', label: '空力' }
];

function cloneSpecs(specs) {
  return {
    ...specs,
    gearRatios: [...specs.gearRatios]
  };
}

export class GarageManager {
  constructor({ modalEl, onSelectCar, onSpecsChange, onToggleOpen }) {
    this.modalEl = modalEl;
    this.onSelectCar = onSelectCar;
    this.onSpecsChange = onSpecsChange;
    this.onToggleOpen = onToggleOpen;

    this.catalog = [];
    this.customSpecsById = {};
    this.activeCarId = null;
    this.activeTab = 'engine';
    this._isOpen = false;
  }

  async init() {
    const res = await fetch('models/cars.json');
    if (!res.ok) {
      throw new Error(`Failed to load models/cars.json (${res.status})`);
    }
    this.catalog = await res.json();
    this.loadSavedState();

    if (!this.activeCarId || !this.catalog.some((c) => c.id === this.activeCarId)) {
      this.activeCarId = this.catalog[0]?.id || null;
    }

    this.renderShell();
    this.renderAll();
  }

  loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed.activeCarId) this.activeCarId = parsed.activeCarId;
      if (parsed.customSpecsById && typeof parsed.customSpecsById === 'object') {
        this.customSpecsById = parsed.customSpecsById;
      }
    } catch {
      // Ignore malformed storage
    }
  }

  saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          activeCarId: this.activeCarId,
          customSpecsById: this.customSpecsById
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  getStockCar(carId) {
    return this.catalog.find((c) => c.id === carId) || this.catalog[0];
  }

  getCarSpecs(carId) {
    const stock = this.getStockCar(carId);
    const saved = this.customSpecsById[carId];
    if (!saved) return cloneSpecs(stock.specs);
    return {
      ...cloneSpecs(stock.specs),
      ...saved,
      gearRatios: Array.isArray(saved.gearRatios)
        ? [...saved.gearRatios]
        : [...stock.specs.gearRatios]
    };
  }

  getActiveCar() {
    const stock = this.getStockCar(this.activeCarId);
    return {
      ...stock,
      specs: this.getCarSpecs(stock.id)
    };
  }

  isOpen() {
    return this._isOpen;
  }

  open() {
    if (this._isOpen) return;
    this._isOpen = true;
    this.modalEl.classList.add('open');
    this.renderAll();
    this.onToggleOpen?.(true);
  }

  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    this.modalEl.classList.remove('open');
    this.onToggleOpen?.(false);
  }

  toggle() {
    if (this._isOpen) this.close();
    else this.open();
  }

  updateSpec(key, value) {
    const specs = this.getCarSpecs(this.activeCarId);
    specs[key] = value;

    // Keep peakTorqueRpm below redlineRpm
    if (key === 'redlineRpm' && specs.peakTorqueRpm > specs.redlineRpm - 600) {
      specs.peakTorqueRpm = Math.max(2500, specs.redlineRpm - 600);
    }
    if (key === 'peakTorqueRpm' && specs.peakTorqueRpm > specs.redlineRpm - 600) {
      specs.peakTorqueRpm = specs.redlineRpm - 600;
    }

    this.customSpecsById[this.activeCarId] = specs;
    this.saveState();
    this.onSpecsChange?.(specs);
    this.renderSummary();
    this.renderCarList();
  }

  updateGearRatio(index, value) {
    const specs = this.getCarSpecs(this.activeCarId);
    specs.gearRatios[index] = value;
    this.customSpecsById[this.activeCarId] = specs;
    this.saveState();
    this.onSpecsChange?.(specs);
  }

  resetActiveToStock() {
    delete this.customSpecsById[this.activeCarId];
    this.saveState();
    const stockSpecs = this.getCarSpecs(this.activeCarId);
    this.onSpecsChange?.(stockSpecs);
    this.renderAll();
  }

  async selectCar(carId) {
    if (carId === this.activeCarId) return;
    this.activeCarId = carId;
    this.saveState();
    const car = this.getActiveCar();
    this.renderAll();
    await this.onSelectCar?.(car);
  }

  renderShell() {
    this.modalEl.innerHTML = `
      <div class="garage-backdrop"></div>
      <div class="garage-window">
        <header class="garage-header">
          <div>
            <h2>GARAGE &amp; CUSTOMIZE</h2>
            <p class="garage-subtitle">車両の乗り換え・エンジン・駆動方式・足回り・空力を調整できます</p>
          </div>
          <button id="garage-close-x" class="icon-btn" type="button">✕</button>
        </header>

        <div class="garage-body">
          <aside class="garage-sidebar">
            <div class="section-title">車両選択</div>
            <div id="garage-car-list" class="car-list"></div>
          </aside>

          <main class="garage-main">
            <div id="garage-summary" class="spec-summary"></div>
            <div id="garage-tabs" class="garage-tabs"></div>
            <div id="garage-controls" class="garage-controls"></div>
          </main>
        </div>

        <footer class="garage-footer">
          <button id="garage-reset-btn" class="secondary-btn" type="button">純正設定に戻す</button>
          <button id="garage-apply-btn" class="primary-btn" type="button">適用してコースに戻る (G)</button>
        </footer>
      </div>
    `;

    this.modalEl.querySelector('.garage-backdrop').addEventListener('click', () => this.close());
    this.modalEl.querySelector('#garage-close-x').addEventListener('click', () => this.close());
    this.modalEl.querySelector('#garage-apply-btn').addEventListener('click', () => this.close());
    this.modalEl.querySelector('#garage-reset-btn').addEventListener('click', () => this.resetActiveToStock());

    this.carListEl = this.modalEl.querySelector('#garage-car-list');
    this.summaryEl = this.modalEl.querySelector('#garage-summary');
    this.tabsEl = this.modalEl.querySelector('#garage-tabs');
    this.controlsEl = this.modalEl.querySelector('#garage-controls');
  }

  renderAll() {
    this.renderCarList();
    this.renderSummary();
    this.renderTabs();
    this.renderControls();
  }

  renderCarList() {
    this.carListEl.innerHTML = '';
    for (const car of this.catalog) {
      const specs = this.getCarSpecs(car.id);
      const { peakPs } = computePeakPowerPs(specs);
      const isSelected = car.id === this.activeCarId;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `car-card${isSelected ? ' selected' : ''}`;
      card.innerHTML = `
        <div class="car-card-top">
          <span class="car-name">${car.name}</span>
          <span class="drive-pill">${specs.drivetrain}</span>
        </div>
        <div class="car-card-meta">${car.category} · ${peakPs} PS / ${specs.mass} kg</div>
        <div class="car-card-desc">${car.description}</div>
      `;
      card.addEventListener('click', () => this.selectCar(car.id));
      this.carListEl.appendChild(card);
    }
  }

  renderSummary() {
    const car = this.getActiveCar();
    const s = car.specs;
    const { peakPs, peakRpm } = computePeakPowerPs(s);
    const pwr = (s.mass / Math.max(1, peakPs)).toFixed(2);
    const frontPct = Math.round(s.frontWeightBias * 100);
    const rearPct = 100 - frontPct;

    this.summaryEl.innerHTML = `
      <div class="summary-chip"><span class="k">最大出力</span><span class="v">${peakPs} PS <small>@ ${peakRpm} rpm</small></span></div>
      <div class="summary-chip"><span class="k">最大トルク</span><span class="v">${s.maxTorque} N·m</span></div>
      <div class="summary-chip"><span class="k">駆動 / 配置</span><span class="v">${s.drivetrain} / ${s.engineLayout}</span></div>
      <div class="summary-chip"><span class="k">車重 / 配分</span><span class="v">${s.mass} kg <small>(${frontPct}:${rearPct})</small></span></div>
      <div class="summary-chip"><span class="k">PWR</span><span class="v">${pwr} <small>kg/PS</small></span></div>
    `;
  }

  renderTabs() {
    this.tabsEl.innerHTML = '';
    for (const tab of TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tab-btn${this.activeTab === tab.id ? ' active' : ''}`;
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        this.activeTab = tab.id;
        this.renderTabs();
        this.renderControls();
      });
      this.tabsEl.appendChild(btn);
    }
  }

  addSlider(parent, { label, hint, min, max, step, value, format, onChange }) {
    const row = document.createElement('div');
    row.className = 'tune-row';

    const top = document.createElement('div');
    top.className = 'tune-row-top';
    const labelEl = document.createElement('span');
    labelEl.className = 'tune-label';
    labelEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.className = 'tune-value';
    valEl.textContent = format(value);
    top.append(labelEl, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => {
      const num = Number(input.value);
      valEl.textContent = format(num);
      onChange(num);
    });

    row.append(top, input);
    if (hint) {
      const hintEl = document.createElement('div');
      hintEl.className = 'tune-hint';
      hintEl.textContent = hint;
      row.appendChild(hintEl);
    }
    parent.appendChild(row);
  }

  addChoice(parent, { label, hint, options, value, onChange }) {
    const row = document.createElement('div');
    row.className = 'tune-row';

    const top = document.createElement('div');
    top.className = 'tune-row-top';
    const labelEl = document.createElement('span');
    labelEl.className = 'tune-label';
    labelEl.textContent = label;
    top.appendChild(labelEl);

    const group = document.createElement('div');
    group.className = 'choice-group';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `choice-btn${value === opt.value ? ' active' : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        onChange(opt.value);
        this.renderControls();
      });
      group.appendChild(btn);
    }

    row.append(top, group);
    if (hint) {
      const hintEl = document.createElement('div');
      hintEl.className = 'tune-hint';
      hintEl.textContent = hint;
      row.appendChild(hintEl);
    }
    parent.appendChild(row);
  }

  renderControls() {
    const s = this.getCarSpecs(this.activeCarId);
    this.controlsEl.innerHTML = '';

    if (this.activeTab === 'engine') {
      this.addSlider(this.controlsEl, {
        label: '最大トルク (Max Torque)',
        hint: '加速力とホイールスピンのしやすさに直結します',
        min: 160, max: 900, step: 10, value: s.maxTorque,
        format: (v) => `${v} N·m`,
        onChange: (v) => this.updateSpec('maxTorque', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'ピークトルク回転数',
        hint: '低めだと低速トルク重視、高めだと高回転型になります',
        min: 3000, max: Math.max(3500, s.redlineRpm - 600), step: 100, value: s.peakTorqueRpm,
        format: (v) => `${v} rpm`,
        onChange: (v) => this.updateSpec('peakTorqueRpm', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'レブリミット (Redline RPM)',
        hint: '高回転まで回せるほど最高馬力と各ギアの伸びが上がります',
        min: 5500, max: 11000, step: 100, value: s.redlineRpm,
        format: (v) => `${v} rpm`,
        onChange: (v) => this.updateSpec('redlineRpm', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'エンジンブレーキ強度',
        min: 0.1, max: 0.7, step: 0.02, value: s.engineBraking,
        format: (v) => `${Math.round(v * 100)}%`,
        onChange: (v) => this.updateSpec('engineBraking', v)
      });
    } else if (this.activeTab === 'drivetrain') {
      this.addChoice(this.controlsEl, {
        label: '駆動方式 (Drivetrain)',
        hint: 'FF: 前輪駆動 / FR・MR・RR: 後輪駆動 / AWD: 四輪駆動',
        options: [
          { value: 'FF', label: 'FF' },
          { value: 'FR', label: 'FR' },
          { value: 'MR', label: 'MR' },
          { value: 'RR', label: 'RR' },
          { value: 'AWD', label: 'AWD' }
        ],
        value: s.drivetrain,
        onChange: (v) => {
          this.updateSpec('drivetrain', v);
          if (v === 'MR') this.updateSpec('engineLayout', 'Mid');
          else if (v === 'RR') this.updateSpec('engineLayout', 'Rear');
          else this.updateSpec('engineLayout', 'Front');
        }
      });
      this.addChoice(this.controlsEl, {
        label: 'エンジン配置 (Engine Layout)',
        hint: 'Midはヨー慣性が小さく鋭い回頭性、Rearはリア荷重重視',
        options: [
          { value: 'Front', label: 'フロント (F)' },
          { value: 'Mid', label: 'ミッド (M)' },
          { value: 'Rear', label: 'リア (R)' }
        ],
        value: s.engineLayout,
        onChange: (v) => this.updateSpec('engineLayout', v)
      });
      if (s.drivetrain === 'AWD') {
        this.addSlider(this.controlsEl, {
          label: 'AWD 前後トルク配分 (Front Split)',
          hint: '前寄りほど安定、後寄りほどFRに近い旋回性になります',
          min: 0.1, max: 0.7, step: 0.05, value: s.awdFrontSplit,
          format: (v) => `前 ${Math.round(v * 100)}% : 後 ${Math.round((1 - v) * 100)}%`,
          onChange: (v) => this.updateSpec('awdFrontSplit', v)
        });
      }
      this.addSlider(this.controlsEl, {
        label: '車両重量 (Mass)',
        min: 750, max: 2100, step: 10, value: s.mass,
        format: (v) => `${v} kg`,
        onChange: (v) => this.updateSpec('mass', v)
      });
      this.addSlider(this.controlsEl, {
        label: '前後重量配分 (Front Weight Bias)',
        hint: '前寄りほど直進安定・アンダーステア、後寄りほどオーバーステア傾向',
        min: 0.35, max: 0.68, step: 0.01, value: s.frontWeightBias,
        format: (v) => `前 ${Math.round(v * 100)}% : 後 ${Math.round((1 - v) * 100)}%`,
        onChange: (v) => this.updateSpec('frontWeightBias', v)
      });
    } else if (this.activeTab === 'transmission') {
      this.addChoice(this.controlsEl, {
        label: 'シフトモード (Shift Mode)',
        hint: 'MT時は E キーでシフトアップ、Q キーでシフトダウン',
        options: [
          { value: 'AT', label: 'AT (自動変速)' },
          { value: 'MT', label: 'MT (手動変速 E/Q)' }
        ],
        value: s.shiftMode,
        onChange: (v) => this.updateSpec('shiftMode', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'ファイナルギア比 (Final Drive)',
        hint: '高いほど加速重視、低いほど最高速重視',
        min: 2.6, max: 5.4, step: 0.05, value: s.finalDrive,
        format: (v) => v.toFixed(2),
        onChange: (v) => this.updateSpec('finalDrive', v)
      });
      s.gearRatios.forEach((ratio, idx) => {
        this.addSlider(this.controlsEl, {
          label: `${idx + 1}速ギア比`,
          min: 0.55, max: 4.5, step: 0.02, value: ratio,
          format: (v) => v.toFixed(2),
          onChange: (v) => this.updateGearRatio(idx, v)
        });
      });
    } else if (this.activeTab === 'suspension') {
      this.addSlider(this.controlsEl, {
        label: 'タイヤグリップ係数 (μ)',
        hint: '高いほどコーナリング限界・加速トラクションが上がります',
        min: 0.8, max: 2.2, step: 0.05, value: s.tireGrip,
        format: (v) => `μ ${v.toFixed(2)}`,
        onChange: (v) => this.updateSpec('tireGrip', v)
      });
      this.addSlider(this.controlsEl, {
        label: '前後グリップバランス (Front Grip Bias)',
        hint: '1.0より大きいとオーバーステア寄り、小さいとアンダーステア寄り',
        min: 0.85, max: 1.15, step: 0.01, value: s.frontGripBias,
        format: (v) => v.toFixed(2),
        onChange: (v) => this.updateSpec('frontGripBias', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'サスペンション剛性',
        hint: '硬いほどロール・ピッチが減り応答性が上がります',
        min: 0.6, max: 1.8, step: 0.05, value: s.suspensionStiffness,
        format: (v) => `${Math.round(v * 100)}%`,
        onChange: (v) => this.updateSpec('suspensionStiffness', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'ブレーキ制動力',
        min: 8000, max: 24000, step: 500, value: s.brakeForce,
        format: (v) => `${v} N`,
        onChange: (v) => this.updateSpec('brakeForce', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'ブレーキバランス (Front Bias)',
        min: 0.5, max: 0.78, step: 0.01, value: s.brakeBias,
        format: (v) => `前 ${Math.round(v * 100)}%`,
        onChange: (v) => this.updateSpec('brakeBias', v)
      });
      this.addSlider(this.controlsEl, {
        label: '最大ステアリング切れ角',
        min: 22, max: 45, step: 1, value: s.maxSteerAngle,
        format: (v) => `${v}°`,
        onChange: (v) => this.updateSpec('maxSteerAngle', v)
      });
    } else if (this.activeTab === 'aero') {
      this.addSlider(this.controlsEl, {
        label: '空気抵抗係数 (Cd)',
        hint: '低いほど高速域の伸び（最高速）が上がります',
        min: 0.2, max: 0.55, step: 0.01, value: s.dragCoeff,
        format: (v) => `Cd ${v.toFixed(2)}`,
        onChange: (v) => this.updateSpec('dragCoeff', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'フロントダウンフォース (Cl Front)',
        hint: '高速コーナーでのフロントの入りを強化します',
        min: 0.0, max: 1.5, step: 0.05, value: s.frontDownforce,
        format: (v) => v.toFixed(2),
        onChange: (v) => this.updateSpec('frontDownforce', v)
      });
      this.addSlider(this.controlsEl, {
        label: 'リアダウンフォース (Cl Rear)',
        hint: '高速域でのリア安定性とトラクションを強化します',
        min: 0.0, max: 2.0, step: 0.05, value: s.rearDownforce,
        format: (v) => v.toFixed(2),
        onChange: (v) => this.updateSpec('rearDownforce', v)
      });
    }
  }
}
