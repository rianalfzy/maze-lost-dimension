// Keyboard, mouse and touch input. Held keys give a direction vector;
// a mouse click (or tap on the maze) asks main.js for a click-to-move target.

export function createInput(canvas, hooks) {
  const held = new Set();
  const KEYMAP = {
    ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  };

  window.addEventListener('keydown', (e) => {
    if (KEYMAP[e.code]) { held.add(KEYMAP[e.code]); e.preventDefault(); }
    if (e.code === 'KeyP') hooks.onPause();
    if (e.code === 'Escape') hooks.onBack();
    if (e.code === 'KeyM') hooks.onMute();
    if (e.code === 'KeyE') hooks.onInteract();
    if (e.code === 'KeyF' || e.code === 'KeyQ') hooks.onScan();
    // Enter/Space confirm only when focus is not on a button, so a focused
    // menu button is activated once by the browser, not twice.
    if ((e.code === 'Enter' || e.code === 'Space') &&
        !e.target.closest?.('button, input, select')) hooks.onConfirm();
    if (e.code === 'KeyR') hooks.onRestart();
  });
  window.addEventListener('keyup', (e) => {
    if (KEYMAP[e.code]) held.delete(KEYMAP[e.code]);
  });
  // A key released while the window is unfocused never sends keyup;
  // clear held directions so the player does not run on by itself.
  window.addEventListener('blur', () => held.clear());

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    hooks.onTap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // On-screen D-pad for mobile: buttons carry data-dir.
  document.querySelectorAll('[data-dir]').forEach((btn) => {
    const dir = btn.dataset.dir;
    const on = (e) => {
      e.preventDefault();
      try { btn.setPointerCapture?.(e.pointerId); } catch { /* synthetic/expired pointer */ }
      held.add(dir);
    };
    const off = (e) => { e.preventDefault(); held.delete(dir); };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointerleave', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  // Touch action buttons: interact / scanner / pause.
  document.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (btn.dataset.action === 'interact') hooks.onInteract();
      if (btn.dataset.action === 'scan') hooks.onScan();
      if (btn.dataset.action === 'pause') hooks.onPause();
    });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  return {
    vector() {
      let x = 0, y = 0;
      if (held.has('left')) x -= 1;
      if (held.has('right')) x += 1;
      if (held.has('up')) y -= 1;
      if (held.has('down')) y += 1;
      const len = Math.hypot(x, y) || 1;
      return { x: x / len, y: y / len, active: x !== 0 || y !== 0 };
    },
    clear() { held.clear(); },
  };
}
