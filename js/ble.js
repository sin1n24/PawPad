// Web Bluetooth での接続と 50ms 周期送信
import {
  SERVICE_UUID,
  CHARACTERISTIC_UUID,
  SEND_INTERVAL_MS,
  PacketParser,
  SendQueue,
} from './protocol.js';

const RECONNECT_DELAYS_MS = [300, 1000, 2000, 4000];

/**
 * イベント:
 *  - state  : detail = { state, name }  state は idle / connecting / connected / reconnecting / sim
 *  - value  : detail = { ch, value }    機体から届いた値
 *  - packet : detail = { dir: 'tx'|'rx', bytes }
 *  - error  : detail = { message }
 */
export class PadLink extends EventTarget {
  constructor() {
    super();
    this.queue = new SendQueue();
    this.parser = new PacketParser();
    this.state = 'idle';
    this.device = null;
    this.characteristic = null;
    this.busy = false;
    this.userClosed = false;
    this.simSink = null;
    this.timer = setInterval(() => this.tick(), SEND_INTERVAL_MS);
    this.onNotify = (e) => this.handleNotify(e);
    this.onGattDisconnected = () => this.handleDisconnect();
  }

  static get supported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  get name() {
    return this.device?.name ?? '';
  }

  get active() {
    return this.state === 'connected' || this.state === 'sim';
  }

  setState(state) {
    this.state = state;
    this.dispatchEvent(new CustomEvent('state', { detail: { state, name: this.name } }));
  }

  /** 機体を選んで接続する。ユーザー操作（タップ）の中から呼ぶこと */
  async connect({ namePrefix = '', showAll = false } = {}) {
    if (!PadLink.supported) throw new Error('このブラウザはWeb Bluetoothに対応していません');
    let options;
    if (showAll) {
      options = { acceptAllDevices: true, optionalServices: [SERVICE_UUID] };
    } else {
      const filter = { services: [SERVICE_UUID] };
      if (namePrefix) filter.namePrefix = namePrefix;
      options = { filters: [filter] };
    }

    // 先に機体を選んでもらう（選択をやめた場合は、今の接続や練習をそのまま続ける）
    const device = await navigator.bluetooth.requestDevice(options);
    await this.disconnect();
    this.device = device;
    this.userClosed = false;
    device.addEventListener('gattserverdisconnected', this.onGattDisconnected);
    this.setState('connecting');
    try {
      await this.openGatt();
    } catch (err) {
      this.teardown();
      this.setState('idle');
      throw err;
    }
  }

  async openGatt() {
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);
    const ch = await service.getCharacteristic(CHARACTERISTIC_UUID);
    this.characteristic = ch;
    this.parser.reset();
    if (ch.properties.notify) {
      ch.addEventListener('characteristicvaluechanged', this.onNotify);
      await ch.startNotifications();
    }
    this.busy = false;
    this.queue.resendAll(); // 画面の状態を機体へ同期
    this.setState('connected');
  }

  /**
   * シミュレーター（機体なし）。送信パケットは実機のかわりに sink(bytes) へ渡る。
   * パケットの組み立てと50ms周期は実機とまったく同じ道を通る。
   */
  async startSim(sink) {
    await this.disconnect();
    this.simSink = sink;
    this.queue.resendAll();
    this.setState('sim');
  }

  /** 仮想ロボットからの通知を、実機の Notify と同じ経路で受ける */
  injectRx(bytes) {
    this.dispatchEvent(new CustomEvent('packet', { detail: { dir: 'rx', bytes } }));
    for (const [ch, value] of this.parser.push(bytes)) {
      this.dispatchEvent(new CustomEvent('value', { detail: { ch, value } }));
    }
  }

  async disconnect() {
    this.userClosed = true;
    const device = this.device;
    this.teardown();
    this.simSink = null;
    if (device?.gatt?.connected) device.gatt.disconnect();
    if (this.state !== 'idle') this.setState('idle');
  }

  teardown() {
    if (this.characteristic) {
      this.characteristic.removeEventListener('characteristicvaluechanged', this.onNotify);
    }
    if (this.device) {
      this.device.removeEventListener('gattserverdisconnected', this.onGattDisconnected);
    }
    this.characteristic = null;
    this.device = null;
    this.busy = false;
  }

  async handleDisconnect() {
    this.characteristic = null;
    this.busy = false;
    if (this.userClosed || !this.device) return;
    this.setState('reconnecting');
    const device = this.device;
    for (const delay of RECONNECT_DELAYS_MS) {
      await new Promise((r) => setTimeout(r, delay));
      if (this.userClosed || this.device !== device) return;
      try {
        await this.openGatt();
        return;
      } catch {
        /* 次の試行へ */
      }
    }
    if (this.device === device && !this.userClosed) {
      this.teardown();
      this.setState('idle');
      this.dispatchEvent(
        new CustomEvent('error', { detail: { message: '接続が切れました。もう一度接続してください' } }),
      );
    }
  }

  handleNotify(event) {
    const view = event.target.value;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    this.dispatchEvent(new CustomEvent('packet', { detail: { dir: 'rx', bytes: bytes.slice() } }));
    for (const [ch, value] of this.parser.push(bytes)) {
      this.dispatchEvent(new CustomEvent('value', { detail: { ch, value } }));
    }
  }

  /** ウィジェットからの出力 */
  set(ch, value) {
    this.queue.set(ch, value);
  }

  /** 50msごと: 変化分を1パケット送る */
  tick() {
    if (this.busy || !this.active) return;
    const packet = this.queue.nextPacket();
    if (!packet) return;
    this.dispatchEvent(new CustomEvent('packet', { detail: { dir: 'tx', bytes: packet } }));
    if (this.state === 'sim') {
      this.simSink?.(packet);
      return;
    }
    if (this.state !== 'connected' || !this.characteristic) return;
    this.busy = true;
    const ch = this.characteristic;
    const write = ch.properties.writeWithoutResponse
      ? ch.writeValueWithoutResponse(packet)
      : ch.writeValueWithResponse(packet);
    write
      .catch(() => {
        /* 切断直前の書き込み失敗は切断処理に任せる */
      })
      .finally(() => {
        this.busy = false;
      });
  }

  /** 周期を待たずに今すぐ送る（画面が裏に回るときの中立値送信用） */
  flush() {
    this.tick();
  }
}
