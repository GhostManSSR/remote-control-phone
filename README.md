# Remote Control Phone

Приложение Expo для удалённого просмотра экрана Android и отправки касаний с браузера на ПК. Production-панель написана на Next.js и разворачивается в Vercel. Работает на Android 11 и новее. Для native Accessibility-модуля требуется собственная сборка — Expo Go не подходит.

## Как пользоваться

### 1. Открыть production-панель

Production-панель доступна по адресу:

```text
https://remote-control-phone.vercel.app
```

Откройте этот адрес в браузере ПК. На странице введите 8-значный код с телефона и нажмите «Запросить подключение». В Vercel используется Next.js Route Handler с WebSocket и Upstash Redis для связи между разными serverless-инстансами.

Снимки экрана не сохраняются на сервере. Панель работает только через HTTPS/WSS. Для локального тестирования Next-приложения используйте WSL и Node.js 22:

```bash
cd /mnt/d/My\ self/myPractice/phone_application_remote_control/remote-control-phone
npx node@22 /usr/bin/npm --prefix web run dev
```

Для локального WebSocket нужен `vercel dev`, а не `next dev`:

```bash
npx --yes node@22 /usr/bin/npm exec --package=vercel@latest -- vercel dev
```

### 2. Собрать APK

Войдите в свой Expo-аккаунт и запустите облачную сборку:

```powershell
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview
```

При первом запуске EAS предложит связать приложение с проектом Expo. По завершении скачайте APK по ссылке из вывода или из Expo dashboard и установите его на телефон. Для локальной сборки с установленным Android SDK используйте `npm run android`. На Windows CMake/Ninja может не собрать проект, если в пути к папке есть пробелы; в таком случае переместите проект, например, в `C:\work\remote-control-phone`, либо используйте облачную сборку EAS.

GitHub Actions собирает APK по тегу вида `v1.0.0`. Перед сборкой workflow разворачивает production-панель в Vercel и записывает полученный production URL в EAS environment variable `EXPO_PUBLIC_RELAY_URL`. APK уже содержит этот адрес, поэтому в приложении нет необходимости вводить сервер вручную.

### 3. Подключить телефон

1. Откройте приложение. Оно уже настроено на `https://remote-control-phone.vercel.app` для release-сборки.
2. Нажмите **Открыть настройки Android** и вручную включите службу **Remote Control Phone** в разделе специальных возможностей. Android покажет системное предупреждение: служба технически может видеть экран и выполнять жесты. Не включайте её, если не доверяете приложению.
3. Вернитесь в приложение и нажмите **Создать код подключения**.
4. На ПК откройте `https://remote-control-phone.vercel.app`, введите одноразовый код с телефона и нажмите **Запросить подключение**.
5. Подтвердите запрос на самом телефоне. После этого экран будет обновляться примерно раз в секунду; клик и перетаскивание по экрану отправляют касание и свайп. Кнопки **Назад** и **Домой** выполняют системные действия.
6. Закончив, нажмите **Остановить сеанс** на телефоне. Если удалённое управление не нужно постоянно, отключите службу в настройках специальных возможностей. Код одноразовый и истекает через 3 минуты.

## Разработка

```powershell
npm install
npm run typecheck
npm run check:server
npm run relay
```

Для работы с native-модулем запускайте полноценную Android-сборку (`npx expo run:android` или EAS), а не Expo Go. Для CI/CD и Next-проверок используйте WSL с Node.js 22.

## CI/CD и release

GitHub Actions запускает lint и test на pull request/main. По git-тегу `vMAJOR.MINOR.PATCH` workflow:

1. Проверяет приложение и Next-панель.
2. Деплоит Next production в Vercel.
3. Записывает production URL в EAS preview environment.
4. Собирает signed Android APK через EAS.
5. Публикует APK в GitHub Release.

Нужны GitHub repository secrets `VERCEL_TOKEN` и `EXPO_TOKEN`. Для Vercel используется проект `remote-control-phone` в scope `ghostmanssrs-projects`, а для Redis подключён Upstash Marketplace integration.

## Ограничения и безопасность

- Поддерживается только Android 11+. Служба специальных возможностей должна быть включена самим владельцем телефона.
- Каждое подключение требует подтверждения на телефоне; постоянных пар, фонового автозапуска или скрытого режима нет.
- Снимки передаются в памяти через relay и не записываются сервером. Не используйте приложение на чужом устройстве без явного согласия.
- Перехват текста с клавиатуры, буфера обмена, аудио и камеры не реализован. Некоторые защищённые приложения и видео могут отображаться чёрным экраном по правилам Android.
- Production relay работает в Vercel Functions и использует Redis для согласования сообщений между serverless-инстансами. Для публичного развёртывания используйте только TLS/WSS.
