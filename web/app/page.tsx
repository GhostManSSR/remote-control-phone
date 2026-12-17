'use client';

import Image from 'next/image';
import { useRef, useState } from 'react';

type RelayMessage = {
  type: string;
  code?: string;
  data?: string;
};

type Point = { x: number; y: number };

export default function Home() {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('Отключено');
  const [active, setActive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [frameSource, setFrameSource] = useState('');
  const socketRef = useRef<WebSocket | null>(null);
  const pointerStartRef = useRef<Point | null>(null);
  const screenRef = useRef<HTMLImageElement>(null);

  const sendCommand = (action: string, details: Record<string, number> = {}) => {
    const socket = socketRef.current;
    if (!connected || socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'command', action, ...details }));
  };

  const connect = () => {
    if (!/^\d{8}$/.test(code)) {
      setStatus('Введите 8 цифр с телефона');
      return;
    }
    socketRef.current?.close();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/api/ws?role=pc`);
    socketRef.current = socket;
    setConnecting(true);
    setStatus('Подключение к серверу…');

    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ type: 'join', code }));
    });
    socket.addEventListener('message', (event) => {
      let message: RelayMessage;
      try {
        message = JSON.parse(String(event.data)) as RelayMessage;
      } catch {
        return;
      }
      if (message.type === 'waiting_for_approval') {
        setStatus('Подтвердите запрос на телефоне');
      }
      if (message.type === 'paired') {
        setConnected(true);
        setConnecting(false);
        setActive(true);
        setStatus('Подключено — сеанс активен');
        socket.send(JSON.stringify({ type: 'command', action: 'capture' }));
      }
      if (message.type === 'pair_rejected') {
        setConnected(false);
        setConnecting(false);
        setStatus('Запрос отклонён на телефоне');
      }
      if (message.type === 'error') {
        const errors: Record<string, string> = {
          code_expired: 'Код неверный или уже истёк',
          phone_busy: 'Телефон уже подключён',
          rate_limited: 'Слишком много попыток. Попробуйте позже',
        };
        setStatus(errors[message.code ?? ''] ?? 'Не удалось подключиться');
        setConnecting(false);
      }
      if (message.type === 'peer_disconnected') {
        setConnected(false);
        setConnecting(false);
        setActive(false);
        setFrameSource('');
        setStatus('Телефон завершил сеанс');
      }
      if (message.type === 'frame' && message.data) {
        setFrameSource(`data:image/jpeg;base64,${message.data}`);
      }
    });
    socket.addEventListener('close', () => {
      if (socketRef.current !== socket) return;
      setConnected(false);
      setConnecting(false);
      setActive(false);
      setStatus(frameSource ? 'Соединение закрыто' : 'Отключено');
    });
    socket.addEventListener('error', () => {
      setStatus('Ошибка соединения');
      setConnecting(false);
    });
  };

  const normalizedPoint = (event: React.PointerEvent<HTMLImageElement>): Point | null => {
    const screen = screenRef.current;
    if (!screen?.naturalWidth || !screen.naturalHeight) return null;
    const rect = screen.getBoundingClientRect();
    const scale = Math.min(rect.width / screen.naturalWidth, rect.height / screen.naturalHeight);
    const width = screen.naturalWidth * scale;
    const height = screen.naturalHeight * scale;
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (rect.height - height) / 2;
    const point = {
      x: (event.clientX - left) / width,
      y: (event.clientY - top) / height,
    };
    return point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 ? point : null;
  };

  const pointerDown = (event: React.PointerEvent<HTMLImageElement>) => {
    if (!connected) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerStartRef.current = normalizedPoint(event);
  };

  const pointerUp = (event: React.PointerEvent<HTMLImageElement>) => {
    if (!connected || !pointerStartRef.current) return;
    event.preventDefault();
    const end = normalizedPoint(event);
    const start = pointerStartRef.current;
    pointerStartRef.current = null;
    if (!end) return;
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (distance > 0.025) {
      sendCommand('swipe', {
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        duration: 350,
      });
    } else {
      sendCommand('tap', end);
    }
  };

  return (
    <main>
      <header>
        <div>
          <div className="brand">REMOTE CONTROL PHONE</div>
          <h1>Управление телефоном</h1>
        </div>
      </header>
      <div className="layout">
        <section className="card screen-card" aria-label="Экран телефона">
          {!frameSource ? (
            <div className="placeholder">
              Введите одноразовый код с телефона, отправьте запрос и подтвердите подключение
              на самом телефоне.
            </div>
          ) : (
            <Image
              ref={screenRef}
              className="screen"
              alt="Текущий экран телефона"
              src={frameSource}
              fill
              unoptimized
              sizes="(max-width: 760px) 100vw, 760px"
              onPointerDown={pointerDown}
              onPointerUp={pointerUp}
              onPointerCancel={() => {
                pointerStartRef.current = null;
              }}
              style={{ display: 'block' }}
            />
          )}
        </section>
        <aside className="card">
          <h2>Подключение</h2>
          <p>
            Введите код с устройства, затем дождитесь подтверждения владельца на телефоне.
          </p>
          <label htmlFor="code">Одноразовый код</label>
          <input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            placeholder="8 цифр"
            value={code}
            disabled={connected}
            onChange={(event) => setCode(event.target.value)}
          />
          <button
            className="primary"
            disabled={connecting || connected}
            onClick={connect}
          >
            Запросить подключение
          </button>
          <div className="status" role="status" aria-live="polite">
            <span className={`lamp ${active ? 'active' : ''}`} />
            <span>{status}</span>
          </div>
          <div className={`controls ${connected ? 'visible' : ''}`}>
            <button className="secondary" onClick={() => sendCommand('back')}>
              Назад
            </button>
            <button className="secondary" onClick={() => sendCommand('home')}>
              Домой
            </button>
          </div>
          <p className="note warning">
            На телефоне будет показан запрос. Экран передаётся только после системного
            разрешения и согласия на подключение.
          </p>
        </aside>
      </div>
      <footer>Используйте только для собственного устройства или с явного согласия владельца.</footer>
    </main>
  );
}
