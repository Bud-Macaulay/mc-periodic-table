import layout from "./layout";
import styles from "./style.css?inline";

import { palette, colorIndices } from "../data/defaultColors";

import { rgbToHex, hexToRgb, mix, StateStyle, ColorTransform } from "./colors";

export type ColorByProperty =
  | ((atomic: number) => number | null | undefined)
  | {
      value: (atomic: number) => number | null | undefined;
      lowColor?: string;
      highColor?: string;
      min?: number;
      max?: number;
    };

const DEFAULT_STATE_STYLE: Required<StateStyle> = {
  base: "#ffffff", // if for some reason the style is missing.
  transforms: {
    0: [], // do nothing.
    1: [{ type: "mix", color: "#06c100", amount: 0.75 }],
    2: [{ type: "mix", color: "#ff0000", amount: 0.6 }],
  },
};

// defined slots inside the cell as strings.
type CellSlot = "topLeft" | "topCenter" | "topRight" | "center" | "bottom";

// loading of a flat array that maps to [0,118] # index 0 should be blank
type DataSource =
  | Array<string | number | null | undefined>
  | ((atomic: number) => string | number | null | undefined);

type CellInteractionMode = "normal" | "noHighlight" | "noInteractive";

export class PeriodicTable extends HTMLElement {
  private state = new Map<number, number>();
  private hoveredAtomic?: number;
  private cells = new Map<number, HTMLElement>();
  private scheduled = false;

  private _fields?: Partial<Record<CellSlot, DataSource>>;

  private _stateCount = 3; // default, on and off.

  private cellModes = new Map<number, CellInteractionMode>();

  private _colorByProperty?: ColorByProperty;
  private _colorByPropertyFn?: (atomic: number) => number | null | undefined;
  private _colorByPropertyMin = 0;
  private _colorByPropertyMax = 1;
  private _colorByPropertyLow = "#0000ff";
  private _colorByPropertyHigh = "#ff0000";
  private _colorByPropertyValues = new Map<number, number>();

  set singleSelect(v) {
    this._singleSelect = v;
  }
  get singleSelect() {
    return this._singleSelect;
  }

  get stateCount() {
    return this._stateCount;
  }

  get hoveredAtomicNumber() {
    return this.hoveredAtomic;
  }

  set stateCount(v: number) {
    this._stateCount = Math.max(1, v);

    for (const [id, value] of this.state) {
      if (value >= this._stateCount) {
        this.state.set(id, 0);
      }
    }

    this.render();
  }

  private _stateStyle?: StateStyle;

  private get resolvedStateStyle(): Required<StateStyle> {
    return {
      base: this._stateStyle?.base ?? DEFAULT_STATE_STYLE.base,
      transforms: {
        0: [],
        1: [],
        2: [],
        3: [],
        4: [],
        ...DEFAULT_STATE_STYLE.transforms,
        ...this._stateStyle?.transforms,
      },
    };
  }

  private onPointerOver = (e: PointerEvent) => {
    const el = (e.target as HTMLElement)?.closest(".cell");

    const atomic = el ? Number(el.dataset.atomic) : undefined;

    if (atomic === this.hoveredAtomic) return;

    this.hoveredAtomic = atomic;

    this.dispatchEvent(
      new CustomEvent("hoverchange", {
        detail: atomic,
      }),
    );
  };

  private onPointerLeave = () => {
    this.hoveredAtomic = undefined;

    this.dispatchEvent(
      new CustomEvent("hoverchange", {
        detail: undefined,
      }),
    );
  };

  setCellInteraction(ids: number[], mode: CellInteractionMode) {
    for (const id of ids) {
      this.cellModes.set(id, mode);

      const cell = this.cells.get(id);
      if (!cell) continue;

      this.applyCellMode(id, cell);
    }
  }

  private applyCellMode(id: number, el: HTMLElement) {
    const mode = this.cellModes.get(id) ?? "normal";

    el.classList.toggle(
      "no-highlight",
      mode === "noHighlight" || mode === "noInteractive",
    );

    el.classList.toggle("no-interaction", mode === "noInteractive");
  }

  set stateStyle(v: StateStyle | undefined) {
    this._stateStyle = v;
    this.render();
  }

  set colorByProperty(v: ColorByProperty | undefined) {
    this._colorByProperty = v;

    if (v) {
      const getValue = typeof v === "function" ? v : v.value;
      const config = typeof v === "function" ? {} : v;

      this._colorByPropertyFn = getValue;
      this._colorByPropertyLow = config.lowColor ?? "#0000ff";
      this._colorByPropertyHigh = config.highColor ?? "#ff0000";

      this._colorByPropertyValues.clear();
      let min = Infinity;
      let max = -Infinity;

      for (let atomic = 1; atomic <= layout.length; atomic++) {
        const val = getValue(atomic);
        if (val !== null && val !== undefined) {
          this._colorByPropertyValues.set(atomic, val);
          if (val < min) min = val;
          if (val > max) max = val;
        }
      }

      this._colorByPropertyMin = config.min ?? min;
      this._colorByPropertyMax = config.max ?? max;

      if (this._colorByPropertyMin >= this._colorByPropertyMax) {
        this._colorByPropertyMin = 0;
        this._colorByPropertyMax = 1;
      }
    } else {
      this._colorByPropertyFn = undefined;
      this._colorByPropertyValues.clear();
    }

    if (this.shadowRoot) this.render();
  }

  get colorByProperty() {
    return this._colorByProperty;
  }

  get fields() {
    return this._fields;
  }

  set fields(value) {
    this._fields = value;
    this.updateFields();
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
    }

    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);

    // attach stylesheet to shadow root
    this.shadowRoot!.adoptedStyleSheets = [sheet];

    this.render();
    this.shadowRoot!.addEventListener("click", this.onClick);
    this.shadowRoot!.addEventListener("pointermove", this.onPointerOver);
    // pointerleave does not reach the shadow root, so listen on the host.
    this.addEventListener("pointerleave", this.onPointerLeave);
  }

  disconnectedCallback() {
    this.shadowRoot?.removeEventListener("click", this.onClick);
    this.shadowRoot?.removeEventListener("pointermove", this.onPointerOver);
    this.removeEventListener("pointerleave", this.onPointerLeave);
  }

  getState() {
    return Object.fromEntries(this.state);
  }

  setState(newState: Record<number, number>) {
    // replace full state
    this.state = new Map(
      Object.entries(newState).map(([k, v]) => [Number(k), v]),
    );

    // re-render visuals for ALL affected cells
    for (const [atomic, el] of this.cells.entries()) {
      const value = this.state.get(atomic) ?? 0;

      el.setAttribute("data-state", String(value));

      const base = this.getBaseColor(atomic);

      if (value === 0) {
        el.style.background = base;
      } else {
        const transforms = this.resolvedStateStyle.transforms[value] ?? [];
        el.style.background = this.applyTransforms(base, transforms);
      }
    }

    this.scheduleNotify();
  }

  get fBlockOffsetPx(): number {
    return Number(this.getAttribute("f-block-offset-px") ?? 0);
  }

  set fBlockOffsetPx(v: number) {
    this.setAttribute("f-block-offset-px", String(v));
    if (this.shadowRoot) this.render();
  }

  getElementData(atomic: number): Record<string, string | number | null | undefined> {
    const data: Record<string, string | number | null | undefined> = {};
    const slots = this._fields;
    if (!slots) return data;
    for (const slot of Object.keys(slots) as CellSlot[]) {
      const source = slots[slot as CellSlot];
      if (!source) continue;
      if (typeof source === "function") {
        data[slot] = source(atomic) ?? null;
      } else {
        data[slot] = source[atomic] ?? null;
      }
    }
    return data;
  }

  private getFieldValue(slot: CellSlot, atomic: number): string {
    const source = this.fields?.[slot];

    if (!source) return "";

    if (typeof source === "function") {
      return String(source(atomic) ?? "");
    }

    return String(source[atomic] ?? "");
  }

  onChange?: (state: Record<number, number>) => void;

  private onClick = (e: Event) => {
    const path = e.composedPath() as HTMLElement[];

    const el = path.find(
      (n) => n instanceof HTMLElement && n.dataset?.atomic,
    ) as HTMLElement | undefined;

    if (!el) return;

    const id = Number(el.dataset.atomic);

    const mode = this.cellModes.get(id) ?? "normal";

    if (mode === "noInteractive") return;

    this.toggle(id);
  };

  private applyTransforms(base: string, transforms: ColorTransform[] = []) {
    let color = hexToRgb(base ?? "#ffffff");

    for (const t of transforms) {
      if (t.type === "mix") {
        color = mix(color, hexToRgb(t.color), t.amount);
      }

      if (t.type === "lighten") {
        color = mix(color, { r: 255, g: 255, b: 255 }, t.amount);
      }

      if (t.type === "darken") {
        color = mix(color, { r: 0, g: 0, b: 0 }, t.amount);
      }
    }

    return rgbToHex(color);
  }

  private getBaseColor(atomic: number): string {
    if (this._colorByProperty) {
      const val = this._colorByPropertyValues.get(atomic);
      if (val !== undefined) {
        const t =
          (val - this._colorByPropertyMin) /
          (this._colorByPropertyMax - this._colorByPropertyMin);
        const clamped = Math.max(0, Math.min(1, t));
        const low = hexToRgb(this._colorByPropertyLow);
        const high = hexToRgb(this._colorByPropertyHigh);
        return rgbToHex(mix(low, high, clamped));
      }
    }

    const key = String(atomic);
    const overrides = this._stateStyle?.baseByAtomic;
    if (overrides && key in overrides) {
      return overrides[key];
    }

    const paletteIndex = colorIndices[atomic];

    if (paletteIndex !== undefined && palette[paletteIndex]) {
      return palette[paletteIndex];
    }

    return this.resolvedStateStyle.base;
  }

  private toggle(id: number) {
    if (this.singleSelect) {
      // clear all previous selections
      for (const key of this.state.keys()) {
        this.state.set(key, 0);

        const el = this.cells.get(key);
        if (el) {
          el.setAttribute("data-state", "0");
          el.style.background = this.getBaseColor(key);
        }
      }
    }

    const next = this.singleSelect
      ? 1
      : ((this.state.get(id) ?? 0) + 1) % this.stateCount;

    this.state.set(id, next);

    const cell = this.cells.get(id);
    if (!cell) return;

    cell.setAttribute("data-state", String(next));

    const base = this.getBaseColor(id);

    if (next === 0) {
      cell.style.background = base;
    } else {
      const transforms = this.resolvedStateStyle.transforms[next] ?? [];
      cell.style.background = this.applyTransforms(base, transforms);
    }

    this.scheduleNotify();
  }

  private updateFields() {
    for (const [atomic, el] of this.cells.entries()) {
      const topLeft = el.querySelector(".top-left");
      const topCenter = el.querySelector(".top-center");
      const topRight = el.querySelector(".top-right");
      const center = el.querySelector(".center");
      const bottom = el.querySelector(".bottom");

      if (topLeft) {
        topLeft.textContent = this.getFieldValue("topLeft", atomic);
      }

      if (topCenter) {
        topCenter.textContent = this.getFieldValue("topCenter", atomic);
      }

      if (topRight) {
        topRight.textContent = this.getFieldValue("topRight", atomic);
      }

      if (center) {
        center.textContent = this.getFieldValue("center", atomic);
      }

      if (bottom) {
        bottom.textContent = this.getFieldValue("bottom", atomic);
      }
    }
  }

  private scheduleNotify() {
    if (this.scheduled) return;

    this.scheduled = true;

    requestAnimationFrame(() => {
      this.scheduled = false;

      const snapshot = this.getState();

      this.onChange?.(snapshot);

      this.dispatchEvent(new CustomEvent("change", { detail: snapshot }));
    });
  }

  private renderCell(atomic: number) {
    return `
    <div class="slot top-left"></div>
    <div class="slot top-center"></div>
    <div class="slot top-right"></div>
    <div class="slot center"></div>
    <div class="slot bottom"></div>
  `;
  }

  private render() {
    const root = this.shadowRoot;
    if (!root) return; // not connected yet; connectedCallback renders.
    this.cells.clear();

    root.innerHTML = `
    <div id="grid"></div>
  `;

    const grid = root.querySelector("#grid")!;

    const data = layout as [number, number][];
    const fBlockRows = new Set([8, 9]);

    data.forEach(([row, col], index) => {
      const atomic = index + 1;
      const el = document.createElement("div");

      const base = this.getBaseColor(atomic);
      const value = this.state.get(atomic) ?? 0;

      el.className = "cell";
      el.style.background =
        value === 0
          ? base
          : this.applyTransforms(base, this.resolvedStateStyle.transforms[value] ?? []);

      el.dataset.atomic = String(atomic);

      el.style.gridRow = String(row);
      el.style.gridColumn = String(col);

      const isFBlock = fBlockRows.has(row);
      if (isFBlock) {
        el.classList.add("f-block-row");
      }

      el.setAttribute("data-state", String(value));
      el.innerHTML = this.renderCell(atomic);

      this.cells.set(atomic, el);
      grid.appendChild(el);

      this.applyCellMode(atomic, el);
    });

    // fill slots via textContent so field values are never parsed as HTML
    this.updateFields();
  }
}

if (!customElements.get("periodic-table")) {
  customElements.define("periodic-table", PeriodicTable);
}
