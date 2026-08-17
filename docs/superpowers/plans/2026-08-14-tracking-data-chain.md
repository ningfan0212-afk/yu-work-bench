# 项目追踪数据链路优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复项目追踪的来源链接、数据源同步、日期解析和最近更新排序，同时保持立项报告模块不变。

**Architecture:** 后端在数据源同步时同时写入每日新闻和项目追踪，并给追踪记录补齐来源与时间元数据；前端只负责展示真实来源、明确缺失状态和按更新时间排序。公众号仍使用普通 HTTP 抓取，失败时走现有手动补录，不增加第三方依赖。

**Tech Stack:** Node.js 内置 HTTP/HTTPS、现有 JSON store、原生浏览器 JavaScript、现有项目 UI helpers。

## Global Constraints

- 不修改 `js/modules/reports.js`。
- 不添加第三方依赖。
- 不把 `https://mp.weixin.qq.com` 作为具体文章链接。
- 无法识别日期时不得猜测。

---

### Task 1: 增强爬取解析

**Files:**
- Modify: `server/crawler.js:114-132`
- Test: `server/crawler.test.js`

**Interfaces:**
- Preserve `parseArticle(html)` return shape `{ title, due }`.
- Add date extraction for explicit year dates, month/day dates and common Chinese deadline phrases.

- [ ] **Step 1: Write the failing test**

Add tests for full-year date, month/day date, and an HTML page with no date. Expected output must be an ISO date string or an empty string without guessing.

- [ ] **Step 2: Run the test to verify it fails**

Run `node --test server/crawler.test.js`. The month/day case must fail against the current parser.

- [ ] **Step 3: Implement minimal parsing**

Extend `parseArticle` to recognize `截止到 8 月 15 日`, `8月15日前`, and existing full-date formats. Use the current year only for an explicit month/day expression and leave `due` empty when no deadline phrase is present.

- [ ] **Step 4: Run the test to verify it passes**

Run `node --test server/crawler.test.js` and then `node --check server/crawler.js`.

### Task 2: Repair data-source synchronization

**Files:**
- Modify: `server/index.js:363-405, 102-124, 2340-2421`
- Test: `server/index.test.js`

**Interfaces:**
- `syncSource(src)` continues returning `{ added, skipped, total }`.
- Tracking records gain `sourceName`, `sourceType`, `sourceUrl`, `createdAt`, and `updatedAt`.

- [ ] **Step 1: Write the failing test**

Cover that a parsed notice is inserted into tracking with the source URL and source name, and that the generic `https://mp.weixin.qq.com` seed value is not treated as a concrete article URL.

- [ ] **Step 2: Run the test to verify it fails**

Run `node --test server/index.test.js`. The current sync only writes policies, so the tracking assertion must fail.

- [ ] **Step 3: Implement minimal synchronization**

Keep the existing policy insertion and add a deduplicated tracking insertion keyed by normalized article URL. Set `sourceName`, `sourceType`, `sourceUrl`, `createdAt`, and `updatedAt`. Update POST and PUT tracking handlers to assign `updatedAt` and preserve `createdAt`.

- [ ] **Step 4: Sanitize seed data**

Change seeded tracking records with generic platform URLs to an empty URL and a source label that indicates the original URL is missing; do not point them at the WeChat platform homepage.

- [ ] **Step 5: Run the test to verify it passes**

Run `node --test server/index.test.js`, `node --check server/index.js`, and verify no line in the changed seed data uses `https://mp.weixin.qq.com` as an article URL.

### Task 3: Improve tracking UI and sorting

**Files:**
- Modify: `js/modules/tracking.js:57-83, 197-220, 230-283`
- Test: `js/modules/tracking.test.js`

**Interfaces:**
- Preserve existing routes and API calls.
- Display source label and “打开原文” only for valid concrete URLs.

- [ ] **Step 1: Write the failing test**

Add pure-function tests for `recent` ordering by `updatedAt`, generic WeChat URL suppression, and the display fallback “原文链接待补录”.

- [ ] **Step 2: Run the test to verify it fails**

Run `node --test js/modules/tracking.test.js`; current code sorts recent items by ID and renders the generic URL as an external link.

- [ ] **Step 3: Implement minimal UI changes**

Sort recent items by `updatedAt` with ID as a fallback. Add a URL guard that accepts only non-generic article/page URLs. Show source type/name and a clear missing-link label. Keep the card’s existing edit/delete actions.

- [ ] **Step 4: Make manual entry explicit**

Keep the existing import modal, but show a useful error when the page cannot be fetched or the title cannot be extracted; users can still use the normal “新建” form.

- [ ] **Step 5: Run the test to verify it passes**

Run `node --test js/modules/tracking.test.js` and `node --check js/modules/tracking.js`.

### Task 4: Full verification and deployment package

**Files:**
- Modify: `version.json`
- Verify: `js/modules/reports.js` unchanged

- [ ] **Step 1: Run all available tests**

Run `node --test server/crawler.test.js server/index.test.js js/modules/tracking.test.js` and syntax-check all changed JavaScript files.

- [ ] **Step 2: Check scope**

Run `git diff -- js/modules/reports.js` or compare its checksum before and after; it must be unchanged. This directory may not have Git metadata, so use a file hash when Git is unavailable.

- [ ] **Step 3: Bump version and package**

Increment the version from `1.5.31` to `1.6.0` and create the deployment archive only after verification passes.
