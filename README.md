# Wassup

Учебный микро-мессенджер на Litestar, WebSocket и WebRTC. Backend передаёт
сообщения и signaling; аудио и видео идут напрямую между браузерами.

## Быстрый запуск

```powershell
Copy-Item .env.example .env
docker compose up --build
```

Откройте [http://localhost:8080](http://localhost:8080) в двух вкладках и
войдите под разными ID.

- Swagger: [http://localhost:8080/api/schema/swagger](http://localhost:8080/api/schema/swagger)
- OpenAPI JSON: [http://localhost:8080/api/schema/openapi.json](http://localhost:8080/api/schema/openapi.json)

WebSocket-протокол не является частью OpenAPI; его форматы описаны в
[архитектурной документации](docs/ARCHITECTURE.md).

## Документация

- [Архитектура и принципы работы](docs/ARCHITECTURE.md)
- [CI/CD и домашний deployment](docs/CI_CD.md)

## Локальная разработка

Backend:

```powershell
cd backend
$env:UV_CACHE_DIR="$PWD\.uv-cache"
uv sync
uv run granian --interface asgi --host 0.0.0.0 --port 8000 --workers 1 --reload messenger.app:app
```

Frontend:

```powershell
cd frontend
npm ci
npm run dev
```

Vite работает на `http://localhost:5173` и проксирует `/api` и `/ws` на
backend.

## Проверки

```powershell
cd backend
uv run pytest

cd ..\frontend
npm test
npm run build
```

E2E ожидает запущенный Compose:

```powershell
cd frontend
npx playwright install chromium
npm run e2e
```

## Ограничения MVP

- Backend presence хранится в памяти и работает с одним worker.
- Нет регистрации, серверной истории и offline-доставки.
- История хранится в `localStorage` отдельно для каждого введённого ID.
- TURN не настроен, поэтому некоторые NAT-пары не установят P2P.
- Для camera/microphone вне `localhost` нужен HTTPS.

