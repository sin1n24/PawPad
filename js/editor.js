// 画面の上でパネルを組み立てるエディター。
// 部品を追加・ドラッグで移動・右下のつまみで大きさ変更・タップで設定を開く。
import { createWidget } from './widgets.js';
import { validatePanel } from './panels.js';

// ───────── 部品の種類と設定項目 ─────────
const LABEL = { key: 'label', label: '名前', kind: 'text' };
const COLOR = { key: 'color', label: '色（空なら見た目の色）', kind: 'color' };
const ch = (key, label, optional = false) => ({ key, label, kind: 'ch', optional });
const int = (key, label, min = 0, max = 254) => ({ key, label, kind: 'int', min, max, optional: true });
const bool = (key, label, fallback = false) => ({ key, label, kind: 'bool', fallback });

export const PARTS = {
  joystick: {
    name: 'スティック',
    desc: '倒した向きを2つのチャンネルに送る。片方だけなら1軸のレバー',
    size: [4, 4],
    fields: [
      LABEL,
      ch('chX', '左右のチャンネル（空なら使わない）', true),
      ch('chY', '前後のチャンネル（空なら使わない）', true),
      int('minX', '左いっぱいの値'),
      int('maxX', '右いっぱいの値'),
      int('minY', '下いっぱいの値'),
      int('maxY', '上いっぱいの値'),
      bool('spring', '指を離すとまんなかに戻る', true),
      bool('invertX', '左右を逆にする'),
      bool('invertY', '前後を逆にする'),
      COLOR,
    ],
    make: (c) => ({ chX: c(), chY: c(), min: 0, max: 254 }),
  },
  slider: {
    name: 'スライダー',
    desc: 'つまみの位置の値を送る',
    size: [2, 4],
    fields: [
      LABEL,
      ch('ch', 'チャンネル'),
      int('min', 'いちばん下（左）の値'),
      int('max', 'いちばん上（右）の値'),
      int('init', 'はじめの値'),
      bool('spring', '指を離すと、はじめの値に戻る'),
      { key: 'dir', label: '向き', kind: 'select', options: [['v', '縦'], ['h', '横']] },
      bool('invert', '向きを逆にする'),
      COLOR,
    ],
    make: (c) => ({ ch: c(), min: 0, max: 254 }),
  },
  button: {
    name: 'ボタン',
    desc: '押している間だけ値が変わる',
    size: [2, 2],
    fields: [
      { key: 'text', label: 'ボタンの文字', kind: 'text' },
      LABEL,
      ch('ch', 'チャンネル'),
      int('on', '押している間の値'),
      int('off', '離しているときの値'),
      COLOR,
    ],
    make: (c) => ({ ch: c(), text: 'ボタン', on: 1, off: 0 }),
  },
  toggle: {
    name: 'スイッチ',
    desc: '押すたびにオン・オフが切り替わる',
    size: [3, 2],
    fields: [LABEL, ch('ch', 'チャンネル'), int('on', 'オンの値'), int('off', 'オフの値'), bool('init', 'はじめからオン'), COLOR],
    make: (c) => ({ ch: c(), on: 1, off: 0 }),
  },
  adjuster: {
    name: 'アジャスタ',
    desc: '＋と−で少しずつ値を変える（トリム調整など）',
    size: [3, 2],
    fields: [LABEL, ch('ch', 'チャンネル'), int('min', 'いちばん小さい値'), int('max', 'いちばん大きい値'), int('init', 'はじめの値'), int('step', '1回で変わる量', 1, 254), COLOR],
    make: (c) => ({ ch: c(), min: 0, max: 254, init: 127, step: 1 }),
  },
  monitor: {
    name: 'モニター',
    desc: 'ロボットから届いた値を数字と小さなグラフで出す',
    size: [3, 3],
    fields: [LABEL, ch('ch', '受け取るチャンネル'), int('min', 'グラフの下の値', -100000, 100000), int('max', 'グラフの上の値', -100000, 100000), { key: 'unit', label: '単位', kind: 'text' }, COLOR],
    make: (c) => ({ ch: c(), min: 0, max: 254 }),
  },
  chart: {
    name: '折れ線グラフ',
    desc: 'ロボットから届いた値を、決まった間隔で記録して線で描く',
    size: [4, 3],
    fields: [
      LABEL,
      ch('ch', '受け取るチャンネル'),
      int('min', 'グラフの下の値', -100000, 100000),
      int('max', 'グラフの上の値', -100000, 100000),
      int('samples', '並べる点の数', 2, 500),
      int('period', '記録する間隔（ミリ秒）', 20, 10000),
      COLOR,
    ],
    make: (c) => ({ ch: c(), min: 0, max: 254, samples: 30, period: 100 }),
  },
  connector: {
    name: 'コネクター',
    desc: 'あるチャンネルの値を、そのまま別のチャンネルへ送る',
    size: [3, 2],
    fields: [LABEL, ch('src', '受け取るチャンネル'), ch('dst', '送るチャンネル'), COLOR],
    make: (c) => ({ src: c(), dst: c() }),
  },
  title: {
    name: 'タイトル',
    desc: '大きな文字',
    size: [6, 1],
    fields: [{ key: 'text', label: '文字', kind: 'text' }],
    make: () => ({ text: 'タイトル' }),
  },
  heading: {
    name: '見出し',
    desc: '区切りの見出し',
    size: [4, 1],
    fields: [{ key: 'text', label: '文字', kind: 'text' }, COLOR],
    make: () => ({ text: '見出し' }),
  },
  note: {
    name: 'メモ',
    desc: '説明の文章。[url=https://…]文字[/url] でリンクになる',
    size: [4, 2],
    fields: [{ key: 'text', label: '文章', kind: 'textarea' }],
    make: () => ({ text: 'メモ' }),
  },
  label: {
    name: '説明',
    desc: '小さな文字（以前からある種類）',
    size: [4, 1],
    fields: [{ key: 'text', label: '文字', kind: 'text' }],
    make: () => ({ text: '説明' }),
  },
};

const ADD_ORDER = ['joystick', 'slider', 'button', 'toggle', 'adjuster', 'monitor', 'chart', 'connector', 'title', 'heading', 'note'];

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 使っていない出力チャンネルを小さい順に配る */
function channelPicker(panel) {
  const used = new Set();
  for (const w of panel.widgets) for (const k of ['ch', 'chX', 'chY', 'src', 'dst']) if (Number.isInteger(w[k])) used.add(w[k]);
  return () => {
    let c = 1;
    while (used.has(c) && c < 254) c++;
    used.add(c);
    return c;
  };
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export class PanelEditor {
  /**
   * root: パネルを描く要素  bar: 道具の帯
   * onDone(panel | null, { originalName }): 保存して終わる / やめる
   * onJson(panel): JSONで編集へ渡す  toast(text)
   */
  constructor({ root, bar, onDone, onJson, toast }) {
    this.root = root;
    this.bar = bar;
    this.onDone = onDone;
    this.onJson = onJson;
    this.toast = toast;
    this.panel = null;
    this.dirty = false;
    this.buildBar();
    this.buildDialogs();
  }

  get active() {
    return this.panel !== null;
  }

  open(panel, { originalName = null } = {}) {
    this.panel = structuredClone(panel);
    this.panel.cols ??= 12;
    this.panel.rows ??= 6;
    this.panel.widgets ??= [];
    this.originalName = originalName;
    this.dirty = false;
    this.cancelArmed = false;
    this.bar.hidden = false;
    document.body.classList.add('editing');
    this.paintBar();
    this.render();
  }

  close() {
    this.panel = null;
    this.bar.hidden = true;
    document.body.classList.remove('editing');
    this.root.replaceChildren();
  }

  // ───────── 道具の帯 ─────────
  buildBar() {
    const name = h('input', 'edit-name');
    name.type = 'text';
    name.placeholder = 'パネルの名前';
    name.setAttribute('aria-label', 'パネルの名前');
    name.addEventListener('input', () => {
      this.panel.name = name.value;
      this.dirty = true;
    });
    const stepper = (label, key) => {
      const box = h('span', 'edit-step');
      const minus = h('button', 'btn', '−');
      const value = h('output', 'edit-step-value');
      const plus = h('button', 'btn', '＋');
      minus.type = plus.type = 'button';
      minus.setAttribute('aria-label', `${label}を減らす`);
      plus.setAttribute('aria-label', `${label}を増やす`);
      minus.addEventListener('click', () => this.resizeGrid(key, -1));
      plus.addEventListener('click', () => this.resizeGrid(key, 1));
      box.append(h('span', 'edit-step-label', label), minus, value, plus);
      return { box, value };
    };
    const cols = stepper('列', 'cols');
    const rows = stepper('行', 'rows');
    const add = h('button', 'btn primary', '＋ 部品');
    add.type = 'button';
    add.addEventListener('click', () => this.openAdd(null));
    const json = h('button', 'btn ghost edit-json', 'JSON（上級）');
    json.type = 'button';
    json.title = 'JSONで直接書き換える（くわしい人向け）';
    json.addEventListener('click', () => {
      const panel = this.panel;
      this.close();
      this.onJson(panel);
    });
    const done = h('button', 'btn primary', '保存');
    done.type = 'button';
    done.addEventListener('click', () => this.finish());
    const cancel = h('button', 'btn ghost', 'やめる');
    cancel.type = 'button';
    cancel.addEventListener('click', () => this.cancel());
    const hint = h('p', 'edit-hint', '空いているマスの＋で部品を足す。部品はドラッグで移動、右下のつまみで大きさ、タップで設定と種類の入れ替え');
    this.bar.replaceChildren(name, cols.box, rows.box, add, done, cancel, json, hint);
    this.barParts = { name, cols: cols.value, rows: rows.value, cancel };
  }

  paintBar() {
    this.barParts.name.value = this.panel.name ?? '';
    this.barParts.cols.textContent = this.panel.cols;
    this.barParts.rows.textContent = this.panel.rows;
    this.barParts.cancel.textContent = this.cancelArmed ? 'もう一度押すと捨てます' : 'やめる';
  }

  resizeGrid(key, d) {
    const next = this.panel[key] + d;
    if (next < 1 || next > 24) return;
    const far = key === 'cols' ? (w) => w.x + w.w : (w) => w.y + w.h;
    if (d < 0 && this.panel.widgets.some((w) => far(w) > next)) {
      this.toast('はみ出す部品があります。先に動かすか小さくしてください');
      return;
    }
    this.panel[key] = next;
    this.dirty = true;
    this.paintBar();
    this.render();
  }

  // ───────── パネルの表示とドラッグ ─────────
  render() {
    const { root, panel } = this;
    root.replaceChildren();
    root.style.setProperty('--cols', panel.cols);
    root.style.setProperty('--rows', panel.rows);
    // マス目を見せる（部品はこの上に重なる）。空いているマスを押すと、そこに部品を足す
    for (let y = 0; y < panel.rows; y++) {
      for (let x = 0; x < panel.cols; x++) {
        const cell = h('button', 'edit-cell', '＋');
        cell.type = 'button';
        cell.setAttribute('aria-label', `${x + 1}列目・${y + 1}行目に部品を足す`);
        cell.style.gridColumn = `${x + 1}`;
        cell.style.gridRow = `${y + 1}`;
        cell.addEventListener('click', () => this.openAdd({ x, y }));
        root.append(cell);
      }
    }
    panel.widgets.forEach((cfg, index) => {
      const widget = createWidget(cfg, () => {});
      widget.destroy?.();
      const node = widget.el;
      node.classList.add('edit-item');
      this.place(node, cfg);
      const cover = h('div', 'edit-cover');
      cover.tabIndex = 0;
      cover.setAttribute('role', 'button');
      cover.setAttribute('aria-label', `${PARTS[cfg.type]?.name ?? cfg.type}「${cfg.label ?? cfg.text ?? ''}」の設定`);
      cover.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.openProps(index);
        }
      });
      const grip = h('div', 'edit-grip');
      grip.setAttribute('aria-hidden', 'true');
      node.append(cover, grip);
      this.drag(cover, node, index, 'move');
      this.drag(grip, node, index, 'size');
      root.append(node);
    });
  }

  place(node, { x, y, w, h: hh }) {
    node.style.gridColumn = `${x + 1} / span ${w}`;
    node.style.gridRow = `${y + 1} / span ${hh}`;
  }

  cell() {
    const r = this.root.getBoundingClientRect();
    return { w: r.width / this.panel.cols, h: r.height / this.panel.rows };
  }

  drag(handle, node, index, mode) {
    let start = null;
    handle.addEventListener('pointerdown', (e) => {
      if (start) return;
      e.preventDefault();
      e.stopPropagation();
      const cfg = this.panel.widgets[index];
      start = { id: e.pointerId, px: e.clientX, py: e.clientY, cfg: { ...cfg }, cell: this.cell(), moved: false };
      try {
        handle.setPointerCapture(e.pointerId);
      } catch {
        /* 合成イベントでは捕捉できないことがある */
      }
      node.classList.add('edit-dragging');
    });
    handle.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.px;
      const dy = e.clientY - start.py;
      if (Math.hypot(dx, dy) > 6) start.moved = true;
      const { cols, rows } = this.panel;
      const s = start.cfg;
      const cfg = this.panel.widgets[index];
      if (mode === 'move') {
        cfg.x = Math.max(0, Math.min(cols - s.w, Math.round(s.x + dx / start.cell.w)));
        cfg.y = Math.max(0, Math.min(rows - s.h, Math.round(s.y + dy / start.cell.h)));
      } else {
        cfg.w = Math.max(1, Math.min(cols - s.x, Math.round(s.w + dx / start.cell.w)));
        cfg.h = Math.max(1, Math.min(rows - s.y, Math.round(s.h + dy / start.cell.h)));
      }
      this.place(node, cfg);
      node.classList.toggle('edit-bad', this.collides(index));
    });
    const end = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const { moved, cfg: before } = start;
      start = null;
      node.classList.remove('edit-dragging', 'edit-bad');
      const cfg = this.panel.widgets[index];
      if (this.collides(index)) {
        Object.assign(cfg, before);
        this.place(node, cfg);
        this.toast('ほかの部品と重なるので、元の場所に戻しました');
        return;
      }
      if (moved) this.dirty = true;
      else if (mode === 'move') this.openProps(index);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  collides(index) {
    const me = this.panel.widgets[index];
    return this.panel.widgets.some((w, i) => i !== index && overlaps(me, w));
  }

  /** 置ける場所を左上から探す。見つからなければ小さくして探す */
  findSpot(w, h) {
    const { cols, rows, widgets } = this.panel;
    for (let size = 0; size < 8; size++) {
      const ww = Math.max(1, Math.min(cols, w - size));
      const hh = Math.max(1, Math.min(rows, h - size));
      for (let y = 0; y + hh <= rows; y++) {
        for (let x = 0; x + ww <= cols; x++) {
          const box = { x, y, w: ww, h: hh };
          if (!widgets.some((o) => overlaps(box, o))) return box;
        }
      }
    }
    return null;
  }

  // ───────── ダイアログ（部品の追加と設定） ─────────
  buildDialogs() {
    // 追加
    this.addDialog = h('dialog', 'sheet');
    const head = h('form', 'sheet-head');
    head.method = 'dialog';
    const close = h('button', 'btn ghost', '✕');
    close.value = 'close';
    close.setAttribute('aria-label', '閉じる');
    head.append(h('h2', '', '部品を追加'), close);
    // 見本は本物の部品なので、開いている間だけ作る（閉じたら片づける）
    this.addList = h('ul', 'part-list part-cards');
    this.addDialog.append(head, this.addList);
    this.addDialog.addEventListener('close', () => this.addList.replaceChildren());

    // 設定
    this.propDialog = h('dialog', 'sheet');
    this.propForm = h('form', 'prop-form');
    this.propForm.method = 'dialog';
    this.propDialog.append(this.propForm);
    this.propDialog.addEventListener('close', () => this.propForm.replaceChildren());
    document.body.append(this.addDialog, this.propDialog);
  }

  /** 部品の見本（本物の部品を小さく描いたもの）と名前のカード */
  partCard(type) {
    const part = PARTS[type];
    const b = h('button', 'part-card');
    b.type = 'button';
    b.dataset.type = type;
    const preview = h('span', 'part-preview');
    preview.setAttribute('aria-hidden', 'true');
    const [w, hh] = part.size;
    const cfg = { type, label: part.name, x: 0, y: 0, w, h: hh, ...part.make(() => 1) };
    const sample = createWidget(cfg, () => {});
    sample.destroy?.();
    if (type === 'chart' || type === 'monitor') sample.onValue?.(cfg.ch, 120);
    // 1マス 64px で本物の大きさに描いてから、見本の枠（128×84）に縮める
    const S = 64;
    const box = h('span', 'part-preview-box');
    box.style.width = `${w * S}px`;
    box.style.height = `${hh * S}px`;
    box.style.transform = `translate(-50%, -50%) scale(${Math.min(128 / (w * S), 84 / (hh * S))})`;
    box.append(sample.el);
    preview.append(box);
    const text = h('span', 'part-text');
    text.append(h('strong', '', part.name), h('small', '', part.desc));
    b.append(preview, text);
    return b;
  }

  /** 部品の一覧を開く。at（マス）を渡すと、そこへ置く */
  openAdd(at) {
    this.addAt = at;
    this.addList.replaceChildren(
      ...ADD_ORDER.map((type) => {
        const li = h('li');
        const b = this.partCard(type);
        b.addEventListener('click', () => {
          this.addDialog.close();
          this.addPart(type, this.addAt);
        });
        li.append(b);
        return li;
      }),
    );
    this.addDialog.showModal();
  }

  /** at のマスから、置ける大きさ（w×h まで）を探す */
  spotAt(at, w, hh) {
    const { cols, rows, widgets } = this.panel;
    for (let ww = Math.min(w, cols - at.x); ww >= 1; ww--) {
      for (let h2 = Math.min(hh, rows - at.y); h2 >= 1; h2--) {
        const box = { x: at.x, y: at.y, w: ww, h: h2 };
        if (!widgets.some((o) => overlaps(box, o))) return box;
      }
    }
    return null;
  }

  addPart(type, at = null) {
    const part = PARTS[type];
    const spot = at ? this.spotAt(at, ...part.size) : this.findSpot(...part.size);
    if (!spot) {
      this.toast('空いている場所がありません。列か行を増やしてください');
      return;
    }
    const cfg = { type, label: ['title', 'heading', 'note', 'label'].includes(type) ? undefined : part.name, ...spot, ...part.make(channelPicker(this.panel)) };
    if (cfg.label === undefined) delete cfg.label;
    this.panel.widgets.push(cfg);
    this.dirty = true;
    this.render();
    this.openProps(this.panel.widgets.length - 1);
  }

  /**
   * 種類を入れ替えた設定を作る。場所・大きさ・名前・色と、使っていたチャンネルは引き継ぐ
   */
  swapType(cfg, type) {
    const part = PARTS[type];
    const old = [cfg.ch, cfg.chX, cfg.chY, cfg.src, cfg.dst].filter((c) => Number.isInteger(c));
    // 足りないぶんは、どの部品も（入れ替える前の自分も）使っていない番号から出す
    const fresh = channelPicker({ widgets: [...this.panel.widgets, cfg] });
    const pick = () => (old.length ? old.shift() : fresh());
    const next = { type, x: cfg.x, y: cfg.y, w: cfg.w, h: cfg.h, ...part.make(pick) };
    const text = ['title', 'heading', 'note', 'label'];
    if (!text.includes(type)) next.label = text.includes(cfg.type) ? (cfg.text ?? part.name) : (cfg.label ?? part.name);
    else next.text = cfg.text ?? cfg.label ?? next.text;
    if (cfg.color && part.fields.some((f) => f.key === 'color')) next.color = cfg.color;
    return next;
  }

  /** 部品の設定を開く。draft があれば、それ（種類を入れ替えたもの）を見せる */
  openProps(index, draft = null) {
    const cfg = draft ?? this.panel.widgets[index];
    const part = PARTS[cfg.type];
    const form = this.propForm;
    form.replaceChildren();
    const head = h('div', 'sheet-head');
    head.append(h('h2', '', part?.name ?? cfg.type));
    form.append(head);
    // 種類の入れ替え（見本のカードから選ぶ）
    const swap = h('details', 'swap');
    swap.append(h('summary', '', '部品の種類を入れ替える'));
    const cards = h('div', 'part-cards swap-cards');
    for (const type of ADD_ORDER) {
      if (type === cfg.type) continue;
      const card = this.partCard(type);
      card.addEventListener('click', () => this.openProps(index, this.swapType(cfg, type)));
      cards.append(card);
    }
    swap.append(cards);
    form.append(swap);
    if (draft) form.append(h('p', 'fineprint tight', '「決める」を押すと入れ替わります。場所・大きさ・名前・チャンネルは引き継ぎます。'));
    const inputs = [];
    for (const f of part?.fields ?? []) {
      const row = h('label', f.kind === 'bool' ? 'check' : 'field');
      let input;
      if (f.kind === 'bool') {
        input = h('input');
        input.type = 'checkbox';
        input.checked = cfg[f.key] ?? f.fallback;
        row.append(input, h('span', '', f.label));
      } else {
        if (f.kind === 'select') {
          input = h('select');
          for (const [value, text] of f.options) {
            const o = h('option', '', text);
            o.value = value;
            input.append(o);
          }
          input.value = cfg[f.key] ?? f.options[0][0];
        } else if (f.kind === 'textarea') {
          input = h('textarea');
          input.rows = 4;
          input.value = cfg[f.key] ?? '';
        } else if (f.kind === 'color') {
          input = h('span', 'color-pick');
          const pick = h('input');
          pick.type = 'color';
          pick.value = cfg.color ?? '#ff9a8b';
          const use = h('input');
          use.type = 'checkbox';
          use.checked = !!cfg.color;
          use.setAttribute('aria-label', 'この部品だけ色を変える');
          pick.addEventListener('input', () => (use.checked = true));
          input.append(use, pick);
          input.read = () => (use.checked ? pick.value : null);
        } else {
          input = h('input');
          input.type = f.kind === 'text' ? 'text' : 'number';
          if (f.kind !== 'text') {
            input.inputMode = 'numeric';
            input.min = f.kind === 'ch' ? 0 : f.min;
            input.max = f.kind === 'ch' ? 254 : f.max;
            input.step = 1;
          }
          input.value = cfg[f.key] ?? '';
        }
        row.append(h('span', '', f.label), input);
      }
      inputs.push([f, input]);
      form.append(row);
    }
    const errors = h('p', 'errors');
    errors.hidden = true;
    const actions = h('div', 'menu-actions');
    const ok = h('button', 'btn primary', '決める');
    ok.type = 'button';
    const remove = h('button', 'btn danger', 'この部品を消す');
    remove.type = 'button';
    const cancel = h('button', 'btn ghost', 'キャンセル');
    cancel.type = 'submit';
    actions.append(ok, remove, cancel);
    form.append(errors, actions);
    // 入力欄で Enter を押したら「決める」と同じにする（キャンセル扱いで閉じないように）
    form.onsubmit = (e) => {
      if (e.submitter === cancel) return;
      e.preventDefault();
      ok.click();
    };

    ok.addEventListener('click', () => {
      const next = { type: cfg.type, x: cfg.x, y: cfg.y, w: cfg.w, h: cfg.h };
      // 設定項目にないキー（以前の書き方など）は残す
      const known = new Set((part?.fields ?? []).map((f) => f.key));
      for (const [k, v] of Object.entries(cfg)) if (!(k in next) && !known.has(k)) next[k] = v;
      for (const [f, input] of inputs) {
        let v;
        if (f.kind === 'bool') v = input.checked === f.fallback && !(f.key in cfg) ? undefined : input.checked;
        else if (f.kind === 'color') v = input.read() ?? undefined;
        else if (f.kind === 'int' || f.kind === 'ch') v = input.value.trim() === '' ? undefined : Number(input.value);
        else v = input.value === '' ? undefined : input.value;
        if (v !== undefined) next[f.key] = v;
      }
      const trial = { ...this.panel, widgets: this.panel.widgets.map((w, i) => (i === index ? next : w)) };
      const problems = validatePanel(trial).filter((m) => !m.startsWith('widgets が空'));
      if (problems.length) {
        errors.textContent = problems.join('\n');
        errors.hidden = false;
        return;
      }
      this.panel.widgets[index] = next;
      this.dirty = true;
      this.propDialog.close();
      this.render();
    });
    remove.addEventListener('click', () => {
      this.panel.widgets.splice(index, 1);
      this.dirty = true;
      this.propDialog.close();
      this.render();
    });
    if (!this.propDialog.open) this.propDialog.showModal();
    else form.scrollTop = 0;
  }

  // ───────── 終わる ─────────
  finish() {
    const panel = this.panel;
    panel.name = (panel.name ?? '').trim() || '新しいパネル';
    const errors = validatePanel(panel);
    if (errors.length) {
      this.toast(errors[0]);
      return;
    }
    const originalName = this.originalName;
    this.close();
    this.onDone(panel, { originalName });
  }

  cancel() {
    if (this.dirty && !this.cancelArmed) {
      this.cancelArmed = true;
      this.paintBar();
      setTimeout(() => {
        if (!this.panel) return;
        this.cancelArmed = false;
        this.paintBar();
      }, 3000);
      return;
    }
    this.close();
    this.onDone(null, {});
  }
}
