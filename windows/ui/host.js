// 和外壳说话的地方。在 Windows 程序里走 Tauri；直接用浏览器打开时（开发时在 Mac 上看效果），
// 改走 windows/dev/serve.py 提供的几个本地地址，或者存在浏览器自己的存储里。
'use strict';

const Host = (() => {
  const tauri = window.__TAURI__;
  if (tauri) {
    return {
      real: true,
      invoke: (cmd, args) => tauri.core.invoke(cmd, args),
      listen: (name, fn) => tauri.event.listen(name, (e) => fn(e.payload)),
    };
  }
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 存不了就算了 */ } },
  };
  const handlers = {};
  const dev = {
    async config_read() { return (await fetch('/dev/config')).json(); },
    async config_mtime() { return (await (await fetch('/dev/config')).json()).mtime; },
    async config_write({ text }) {
      const r = await fetch('/dev/config', { method: 'POST', body: text });
      if (!r.ok) throw new Error('write failed');
      return (await r.json()).mtime;
    },
    cache_read({ name }) { return ls.get('cache_' + name); },
    cache_write({ name, text }) { ls.set('cache_' + name, text); },
    store_get() { try { return JSON.parse(ls.get('state') || '{}'); } catch (e) { return {}; } },
    store_set({ key, value }) { const s = dev.store_get(); s[key] = value; ls.set('state', JSON.stringify(s)); },
    async http_get({ url }) {
      const r = await fetch('/proxy?url=' + encodeURIComponent(url));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    },
    shell_info() { return { version: 'dev', hotkey_ok: true, shown: true, inside: false }; },
    autostart_get() { return false; },
  };
  return {
    real: false,
    async invoke(cmd, args = {}) { return dev[cmd] ? dev[cmd](args) : undefined; },
    listen(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
    /** 开发时模拟外壳发来的事件 */
    emit(name, payload) { (handlers[name] || []).forEach((f) => f(payload)); },
  };
})();
