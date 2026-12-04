import { StatusBar } from 'expo-status-bar';
import { requireNativeModule } from 'expo';
import * as Crypto from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

type RemoteAccessibilityModule = {
  isEnabled(): boolean;
  openSettings(): void;
  capture(): Promise<string>;
  tap(x: number, y: number): boolean;
  swipe(x1: number, y1: number, x2: number, y2: number, duration: number): boolean;
  back(): boolean;
  home(): boolean;
};

const remoteAccessibility =
  requireNativeModule<RemoteAccessibilityModule>('RemoteAccessibility');

type RelayMessage = {
  type: string;
  code?: string;
  requestId?: string;
  approved?: boolean;
  action?: string;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  duration?: number;
};

export default function App() {
  const [relayUrl, setRelayUrl] = useState('');
  const [accessibilityEnabled, setAccessibilityEnabled] = useState(false);
  const [pairingCode, setPairingCode] = useState('');
  const [status, setStatus] = useState('Отключено');
  const socketRef = useRef<WebSocket | null>(null);
  const captureTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const captureBusyRef = useRef(false);

  useEffect(() => {
    const refresh = () => {
      const enabled = remoteAccessibility.isEnabled();
      setAccessibilityEnabled(enabled);
      if (!enabled && socketRef.current) stopSession();
    };
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => {
      clearInterval(timer);
      if (captureTimerRef.current) clearInterval(captureTimerRef.current);
      if (socketRef.current) {
        socketRef.current.onclose = null;
        socketRef.current.close();
      }
    };
  }, []);

  const stopSession = () => {
    if (captureTimerRef.current) {
      clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
    }
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    setPairingCode('');
    setStatus('Отключено');
  };

  const captureAndSend = async (socket: WebSocket) => {
    if (captureBusyRef.current || socket.readyState !== WebSocket.OPEN) return;
    captureBusyRef.current = true;
    try {
      const image = await remoteAccessibility.capture();
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'frame', data: image }));
      }
    } catch (error) {
      console.warn('Screen capture failed', error);
    } finally {
      captureBusyRef.current = false;
    }
  };

  const handleMessage = (socket: WebSocket, message: RelayMessage) => {
    if (message.type === 'pair_request' && message.requestId) {
      Alert.alert(
        'Запрос на подключение',
        'Разрешить этому компьютеру видеть экран и управлять касаниями?',
        [
          {
            text: 'Отклонить',
            style: 'cancel',
            onPress: () => {
              if (socket.readyState === WebSocket.OPEN) socket.send(
                JSON.stringify({
                  type: 'pair_response',
                  requestId: message.requestId,
                  approved: false,
                }),
              );
            },
          },
          {
            text: 'Разрешить',
            onPress: () => {
              if (socket.readyState === WebSocket.OPEN) socket.send(
                JSON.stringify({
                  type: 'pair_response',
                  requestId: message.requestId,
                  approved: true,
                }),
              );
            },
          },
        ],
        { cancelable: false },
      );
      return;
    }

    if (message.type === 'paired') {
      setStatus('Компьютер подключён — сеанс активен');
      void captureAndSend(socket);
      captureTimerRef.current = setInterval(() => {
        void captureAndSend(socket);
      }, 1200);
      return;
    }

    if (message.type === 'pair_rejected') {
      setStatus('Запрос отклонён');
      return;
    }

    if (message.type === 'peer_disconnected') {
      setStatus('Компьютер отключился');
      if (captureTimerRef.current) clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
      return;
    }

    if (message.type === 'error') {
      setStatus(message.code === 'code_expired' ? 'Код истёк — запустите сеанс снова' : 'Ошибка подключения');
      return;
    }

    if (message.type !== 'command') return;
    switch (message.action) {
      case 'capture':
        void captureAndSend(socket);
        break;
      case 'tap':
        if (typeof message.x === 'number' && typeof message.y === 'number') {
          remoteAccessibility.tap(message.x, message.y);
        }
        break;
      case 'swipe':
        if (
          typeof message.x1 === 'number' &&
          typeof message.y1 === 'number' &&
          typeof message.x2 === 'number' &&
          typeof message.y2 === 'number'
        ) {
          remoteAccessibility.swipe(
            message.x1,
            message.y1,
            message.x2,
            message.y2,
            message.duration ?? 350,
          );
        }
        break;
      case 'back':
        remoteAccessibility.back();
        break;
      case 'home':
        remoteAccessibility.home();
        break;
      default:
        break;
    }
  };

  const startSession = () => {
    if (!remoteAccessibility.isEnabled()) {
      Alert.alert(
        'Нужно включить службу',
        'Откройте настройки специальных возможностей и включите Remote Control Phone. Android покажет системное предупреждение о доступе.',
        [
          { text: 'Отмена', style: 'cancel' },
          { text: 'Открыть настройки', onPress: () => remoteAccessibility.openSettings() },
        ],
      );
      return;
    }

    let url: URL;
    try {
      url = new URL(relayUrl.trim());
      if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) throw new Error();
    } catch {
      Alert.alert('Неверный адрес', 'Введите адрес сервера, например https://your-server.example');
      return;
    }

    const host = url.hostname.toLowerCase();
    const isLocalHost =
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.local') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (!['https:', 'wss:'].includes(url.protocol) && !isLocalHost) {
      Alert.alert('Нужно защищённое соединение', 'Для подключения через интернет используйте HTTPS/WSS.');
      return;
    }

    if (url.protocol === 'https:') url.protocol = 'wss:';
    else if (url.protocol === 'http:') url.protocol = 'ws:';
    url.pathname = '/ws';
    url.search = '?role=phone';
    const randomBytes = Crypto.getRandomBytes(4);
    const randomValue =
      randomBytes[0] * 0x1000000 +
      randomBytes[1] * 0x10000 +
      randomBytes[2] * 0x100 +
      randomBytes[3];
    const code = String(10_000_000 + (randomValue % 90_000_000));
    const socket = new WebSocket(url.toString());
    socketRef.current = socket;
    setStatus('Подключение к серверу…');

    socket.onopen = () => {
      setPairingCode(code);
      setStatus('Ожидание ввода кода на компьютере');
      socket.send(JSON.stringify({ type: 'register', code }));
    };
    socket.onmessage = (event) => {
      try {
        handleMessage(socket, JSON.parse(String(event.data)) as RelayMessage);
      } catch (error) {
        console.warn('Invalid relay message', error);
      }
    };
    socket.onerror = () => setStatus('Не удалось подключиться к серверу');
    socket.onclose = () => {
      if (socketRef.current === socket) {
        socketRef.current = null;
        if (captureTimerRef.current) clearInterval(captureTimerRef.current);
        captureTimerRef.current = null;
        setPairingCode('');
        setStatus('Соединение закрыто');
      }
    };
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <StatusBar style="light" />
      <Text style={styles.eyebrow}>REMOTE CONTROL PHONE</Text>
      <Text style={styles.title}>Ваш телефон —{'\n'}под вашим контролем</Text>
      <Text style={styles.description}>
        Временная передача экрана и касаний на доверенный компьютер. Никаких скрытых
        подключений или сохранения снимков.
      </Text>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>1. Сервер подключения</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          onChangeText={setRelayUrl}
          placeholder="https://your-server.example"
          placeholderTextColor="#71809a"
          style={styles.input}
          value={relayUrl}
        />
        <Text style={styles.helper}>
          Адрес вашего сервера с HTTPS. Локальный адрес разрешён только в тестовой сети.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>2. Системное разрешение</Text>
        <View style={styles.statusRow}>
          <View style={[styles.dot, accessibilityEnabled ? styles.dotOn : styles.dotOff]} />
          <Text style={styles.statusText}>
            {accessibilityEnabled ? 'Служба специальных возможностей включена' : 'Служба не включена'}
          </Text>
        </View>
        <Text style={styles.helper}>
          Android требует включить её вручную. Разрешение нужно только для скриншотов и
          жестов, поступивших во время подтверждённого сеанса.
        </Text>
        <Pressable
          onPress={() => remoteAccessibility.openSettings()}
          style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryButtonText}>Открыть настройки Android</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>3. Подключить компьютер</Text>
        <Text style={styles.statusText}>{status}</Text>
        {pairingCode ? (
          <View style={styles.codeBox}>
            <Text style={styles.codeLabel}>Введите этот код на компьютере</Text>
            <Text selectable style={styles.code}>{pairingCode}</Text>
            <Text style={styles.helper}>Код одноразовый, истекает через 3 минуты.</Text>
          </View>
        ) : null}
        {pairingCode ? (
          <Pressable
            onPress={stopSession}
            style={({ pressed }) => [styles.stopButton, pressed && styles.pressed]}
          >
            <Text style={styles.stopButtonText}>Остановить сеанс</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={startSession}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>Создать код подключения</Text>
          </Pressable>
        )}
      </View>
      <Text style={styles.footer}>Подтверждайте только свои устройства или сеансы с явного согласия владельца.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: '#0a1020',
    paddingHorizontal: 22,
    paddingTop: 64,
    paddingBottom: 42,
  },
  eyebrow: { color: '#80a9ff', fontSize: 11, fontWeight: '700', letterSpacing: 2 },
  title: { color: '#f5f7ff', fontSize: 34, fontWeight: '800', lineHeight: 40, marginTop: 12 },
  description: { color: '#a5b1c8', fontSize: 15, lineHeight: 23, marginTop: 12, marginBottom: 24 },
  card: { backgroundColor: '#131d31', borderColor: '#22314d', borderRadius: 18, borderWidth: 1, marginBottom: 14, padding: 18 },
  sectionTitle: { color: '#f5f7ff', fontSize: 16, fontWeight: '700', marginBottom: 14 },
  input: { backgroundColor: '#0b1324', borderColor: '#2a3c5d', borderRadius: 11, borderWidth: 1, color: '#fff', fontSize: 15, paddingHorizontal: 13, paddingVertical: 12 },
  helper: { color: '#8492ab', fontSize: 12, lineHeight: 18, marginTop: 10 },
  statusRow: { alignItems: 'center', flexDirection: 'row', gap: 9, marginBottom: 8 },
  dot: { borderRadius: 5, height: 9, width: 9 },
  dotOn: { backgroundColor: '#38d6a5' },
  dotOff: { backgroundColor: '#f0a94f' },
  statusText: { color: '#dce4f2', fontSize: 14, lineHeight: 20 },
  secondaryButton: { alignItems: 'center', borderColor: '#344969', borderRadius: 11, borderWidth: 1, marginTop: 15, paddingVertical: 12 },
  secondaryButtonText: { color: '#c4d5f4', fontSize: 14, fontWeight: '600' },
  primaryButton: { alignItems: 'center', backgroundColor: '#4b78f0', borderRadius: 12, marginTop: 15, paddingVertical: 14 },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  stopButton: { alignItems: 'center', backgroundColor: '#572b3a', borderRadius: 12, marginTop: 15, paddingVertical: 14 },
  stopButtonText: { color: '#ffd9df', fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.78 },
  codeBox: { alignItems: 'center', backgroundColor: '#0b1324', borderColor: '#2a3c5d', borderRadius: 12, borderWidth: 1, marginTop: 14, padding: 16 },
  codeLabel: { color: '#a5b1c8', fontSize: 13 },
  code: { color: '#f5f7ff', fontSize: 34, fontWeight: '800', letterSpacing: 7, marginVertical: 6 },
  footer: { color: '#71809a', fontSize: 12, lineHeight: 18, marginTop: 3, textAlign: 'center' },
});
