const codeInput = document.getElementById('code');
const connectButton = document.getElementById('connect');
const statusText = document.getElementById('status-text');
const lamp = document.getElementById('lamp');
const screen = document.getElementById('screen');
const placeholder = document.getElementById('placeholder');
const controls = document.querySelector('.connected-only');
let socket;
let connected = false;
let pointerStart;

function setStatus(message, active = false) {
  statusText.textContent = message;
  lamp.classList.toggle('active', active);
}

function sendCommand(action, details = {}) {
  if (connected && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'command', action, ...details }));
  }
}

connectButton.addEventListener('click', () => {
  const code = codeInput.value.trim();
  if (!/^\d{8}$/.test(code)) {
    setStatus('Введите 8 цифр с телефона');
    return;
  }
  if (socket) socket.close();
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const attemptSocket = new WebSocket(`${protocol}//${location.host}/ws?role=pc`);
  socket = attemptSocket;
  connectButton.disabled = true;
  setStatus('Подключение к серверу…');
  attemptSocket.addEventListener('open', () => attemptSocket.send(JSON.stringify({ type: 'join', code })), { once: true });
  attemptSocket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'waiting_for_approval') setStatus('Подтвердите запрос на телефоне');
    if (message.type === 'paired') {
      connected = true;
      codeInput.disabled = true;
      controls.style.display = 'grid';
      setStatus('Подключено — сеанс активен', true);
      sendCommand('capture');
    }
    if (message.type === 'pair_rejected') {
      connected = false;
      connectButton.disabled = false;
      setStatus('Запрос отклонён на телефоне');
    }
    if (message.type === 'error') {
      const errors = {
        code_expired: 'Код неверный или уже истёк',
        phone_busy: 'Телефон уже подключён',
        rate_limited: 'Слишком много попыток. Попробуйте позже',
      };
      setStatus(errors[message.code] || 'Не удалось подключиться');
      connectButton.disabled = false;
    }
    if (message.type === 'peer_disconnected') {
      connected = false;
      connectButton.disabled = false;
      codeInput.disabled = false;
      controls.style.display = 'none';
      screen.removeAttribute('src');
      screen.style.display = 'none';
      placeholder.style.display = 'block';
      setStatus('Телефон завершил сеанс');
    }
    if (message.type === 'frame' && typeof message.data === 'string') {
      screen.src = `data:image/jpeg;base64,${message.data}`;
      screen.style.display = 'block';
      placeholder.style.display = 'none';
    }
  });
  attemptSocket.addEventListener('close', () => {
    if (socket !== attemptSocket) return;
    connected = false;
    connectButton.disabled = false;
    codeInput.disabled = false;
    controls.style.display = 'none';
    if (screen.style.display === 'block') setStatus('Соединение закрыто');
  });
  attemptSocket.addEventListener('error', () => {
    setStatus('Ошибка соединения');
    connectButton.disabled = false;
  });
});

function getNormalizedPoint(event) {
  const rect = screen.getBoundingClientRect();
  if (!screen.naturalWidth || !screen.naturalHeight) return null;
  const scale = Math.min(rect.width / screen.naturalWidth, rect.height / screen.naturalHeight);
  const width = screen.naturalWidth * scale;
  const height = screen.naturalHeight * scale;
  const left = rect.left + (rect.width - width) / 2;
  const top = rect.top + (rect.height - height) / 2;
  const x = (event.clientX - left) / width;
  const y = (event.clientY - top) / height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

screen.addEventListener('pointerdown', (event) => {
  if (!connected) return;
  event.preventDefault();
  screen.setPointerCapture(event.pointerId);
  pointerStart = getNormalizedPoint(event);
});
screen.addEventListener('pointerup', (event) => {
  if (!connected || !pointerStart) return;
  event.preventDefault();
  const end = getNormalizedPoint(event);
  if (end) {
    const distance = Math.hypot(end.x - pointerStart.x, end.y - pointerStart.y);
    if (distance > 0.025) {
      sendCommand('swipe', { x1: pointerStart.x, y1: pointerStart.y, x2: end.x, y2: end.y, duration: 350 });
    } else {
      sendCommand('tap', end);
    }
  }
  pointerStart = null;
});
screen.addEventListener('pointercancel', () => { pointerStart = null; });
controls.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (button) sendCommand(button.dataset.action);
});
window.addEventListener('beforeunload', () => socket?.close());
