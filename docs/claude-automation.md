# Автоматизация Claude Code для Tarmaq

Кратко: что стоит подключить, чтобы Claude работал с проектом быстрее и меньше ошибался. Подготовлено по навыку `claude-automation-recommender`. Ничего из списка пока не установлено.

**Профиль проекта:** React 19 + Vite + Tailwind 4 + Astryx на клиенте, Express 5 + `node:sqlite` на сервере, TypeScript. Тестов и CI нет, проверка качества держится на `npm run typecheck` и `astryx doctor`.

## MCP-серверы

- **Playwright.** Открывать приложение и проверять экраны на ширинах 360, 768 и 1440 px: прыжки вёрстки, корзину, печать чека. Сейчас это проверяется только глазами.
  `claude mcp add playwright -- npx @playwright/mcp@latest`
- **context7.** Актуальная документация React 19, Tailwind 4 и Express 5 вместо ответов по памяти.
  `claude mcp add context7 -- npx -y @upstash/context7-mcp`

## Хуки (`.claude/settings.json`)

- **Проверка типов после правки.** После изменения `.ts` или `.tsx` запускать `npm run typecheck`, чтобы ошибка была видна сразу, а не на сборке.
- **Защита данных.** Запретить правки `data/` (база с клиентами и долгами) и `.env`.

## Навыки (`.claude/skills/`)

- **`/release-check`.** Одна команда перед сдачей: `npm run build`, затем `npx astryx doctor --built client/dist` (этого требует `AGENTS.md`). Вызов только пользователем.

## Субагенты (`.claude/agents/`)

- **ui-reviewer.** Проверяет изменения по правилам `AGENTS.md` (без `div`, без хардкода цветов и пикселей), подписи и поведение на телефоне и ТСД.
- **money-reviewer.** Проверяет код оплат, долгов и остатков: суммы, частичную оплату, повторную выдачу.

## Плагины

- **typescript-lsp.** Переход к определениям и ошибки типов прямо в работе Claude.
  `/plugin install typescript-lsp`

Попросите Claude настроить любой пункт или подобрать больше вариантов в нужной категории.
