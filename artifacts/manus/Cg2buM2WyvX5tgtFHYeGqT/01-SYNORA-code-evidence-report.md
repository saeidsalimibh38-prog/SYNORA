# گزارش شواهد کد SYNORA

**مخزن:** `saeidsalimibh38-prog/SYNORA`  
**شاخه:** `rebuild/telegram-hub-v1`  
**دامنه بررسی:** فقط شش فایل تعیین‌شده در درخواست.  
**وضعیت تغییرات:** هیچ فایل مخزن تغییر نکرد؛ Commit یا Push انجام نشد.

## ۱) آیا درخواست اصلاح واقعاً به همان Manus Task ID ارسال می‌شود؟

**مسیرها و توابع واقعی**

- `telegram-hub/src/self-correction.js` — تابع `requestSelfCorrection`، خطوط 45–71.
- `telegram-hub/src/index.js` — تابع `handleManusWebhook`، خطوط 1038–1078 و 1137–1151.
- `telegram-hub/src/index.js` — تابع `submitToManus`، خطوط 483–485.

**قطعه‌کد مستندکننده**

در `handleManusWebhook`، شناسه از خود رویداد Manus استخراج می‌شود و سپس همان شناسه برای بازیابی Job استفاده می‌شود:

```js
const taskId = String(detail.task_id || event.task_id || "");
...
const lookup = await stateRequest(env, "/tasks/" + encodeURIComponent(taskId));
```

`index.js:1049–1051, 1077–1079`

سپس همین `taskId` به `requestSelfCorrection` داده می‌شود و callback ارسال دقیقاً آن را به `sendManusTaskMessage` می‌دهد:

```js
const correction = await requestSelfCorrection({
  request: job.text,
  taskId,
  report: preDeliveryQuality,
  ...
  sendCorrection: (existingTaskId, prompt) =>
    sendManusTaskMessage(env, existingTaskId, prompt),
  ...
});
```

`index.js:1137–1151`

در تابع اصلاح نیز همان شناسه بدون ساخت شناسه جدید ارسال می‌شود:

```js
await sendCorrection(taskId, prompt);
```

`self-correction.js:45–65`

برای ادامه پروژه هم همین الگو در مسیر عادی وجود دارد:

```js
if (project?.taskId) {
  await sendManusTaskMessage(env, project.taskId, taskText, uploaded?.fileId || null);
  const saved = await stateRequest(env, "/jobs/" + job.id + "/followup", "POST", { projectId: project.id });
}
```

`index.js:483–486`

**نتیجه قطعی:** بله. در مسیر اصلاح خودکار، `taskId` از رویداد توقف Manus گرفته می‌شود و همان مقدار به `sendManusTaskMessage` می‌رسد. در این مسیر `createTask` فراخوانی نمی‌شود و Task جدید ساخته نمی‌شود. تنها محدودیت عملی این است که اگر `claimCorrection` موفق نشود یا سقف تلاش‌ها پر شده باشد، ارسال انجام نمی‌شود.

## ۲) چه شرایطی باعث فعال‌شدن Quality Engine و درخواست اصلاح می‌شود؟

**مسیرها و توابع واقعی**

- `telegram-hub/src/quality-engine.js` — تابع `evaluateExecutionQuality`، خطوط 12–79.
- `telegram-hub/src/self-correction.js` — تابع `shouldRequestSelfCorrection`، خطوط 7–11.
- `telegram-hub/src/self-correction.js` — تابع `requestSelfCorrection`، خطوط 55–70.
- `telegram-hub/src/index.js` — تابع `handleManusWebhook`، خطوط 1119–1159.

**قطعه‌کد مستندکننده**

Quality Engine این کنترل‌ها را محاسبه می‌کند:

```js
const checks = {
  resultTextPresent,
  expectedArtifactPresent: !expectsArtifact || received > 0,
  artifactCountConsistent: received === artifacts.length,
  allArtifactsValidated: ...,
  allArtifactsArchived: ...,
  allArtifactsDelivered: ...,
  noArchiveError: !input.archiveError,
  archiveIntegrity: artifacts.length === 0 ? !expectsArtifact : input.archiveVerified === true,
  noDeliveryFailures: !Array.isArray(input.deliveryFailures) || input.deliveryFailures.length === 0
};
```

`quality-engine.js:19–32`

هشدارها برای نبود متن نتیجه، نبود فایل مورد انتظار، اختلاف تعداد، شکست اعتبارسنجی، نبود آرشیو، نبود تأیید تحویل، خطای آرشیو و شکست تحویل تولید می‌شوند؛ سپس وضعیت این‌گونه تعیین می‌شود:

```js
const hardFailure = !resultTextPresent && received === 0
  || artifacts.some(item => item.validation?.ok === false);
const status = hardFailure ? "failed" : warnings.length ? "warning" : "passed";
```

`quality-engine.js:34–63`

در مرحله پیش از تحویل، همین Engine با نتیجه Manus، پیوست‌ها، وضعیت آرشیو و شمارش فایل‌ها اجرا می‌شود:

```js
const preDeliveryQuality = evaluateExecutionQuality({
  resultText: message,
  expectsArtifact,
  deliveryRequired: false,
  artifacts: sourceAttachments.map(...),
  archiveError: artifactError,
  archiveVerified: ...,
  receivedArtifactCount: sourceAttachments.length
});
```

`index.js:1119–1136`

فعال‌سازی اصلاح فقط در صورت غیر `passed` بودن گزارش و کمتر بودن تعداد تلاش از سقف انجام می‌شود:

```js
return Boolean(report && report.status !== "passed"
  && Number.isInteger(Number(attempts))
  && Number(attempts) < maxAttempts);
```

`self-correction.js:7–11`

و در State سقف مستقل نیز دو تلاش اعمال شده است:

```js
if (correction.status === "sending" || correction.status === "review" || correction.attempts >= 2) {
  return { acquired: false, correction };
}
```

`state.js:588–595`

**نتیجه قطعی:** درخواست اصلاح وقتی فعال می‌شود که Quality Engine وضعیت `warning` یا `failed` بدهد، تعداد تلاش فعلی کمتر از `MAX_SELF_CORRECTION_ATTEMPTS` یعنی ۲ باشد، و Claim اصلاح در State با موفقیت گرفته شود. `failed` صریحاً در نبود هم‌زمان متن و فایل، یا شکست اعتبارسنجی یک Artifact رخ می‌دهد. `warning` برای سایر نقص‌های ثبت‌شده، مانند نبود آرشیو/تحویل/یکپارچگی یا هشدارهای اعتبارسنجی، کافی است تا اصلاح درخواست شود.

## ۳) آیا نقص معنایی داخل `test.json` شناسایی می‌شود یا فقط اعتبار ZIP بررسی می‌شود؟

**مسیر و تابع واقعی**

- `telegram-hub/src/artifact-validation.js` — تابع `validateArtifact`، خطوط 94–143.
- توابع کمکی `inspectZipCentralDirectory`، `detectType` و `expectedMatches`، خطوط 22–87.

**قطعه‌کد مستندکننده**

برای فایل‌های JSON فقط Parse نحوی انجام می‌شود:

```js
if (expected === "json" && detected === "text") {
  try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)); }
  catch { checks.signature = false; }
}
```

`artifact-validation.js:103–118`

برای قالب‌های ZIP مانند `zip`, `docx`, `xlsx`, `pptx` و `apk`، ساختار Central Directory و برای APK وجود Manifest بررسی می‌شود:

```js
archiveStructure: expected !== "zip" || zipEntries !== null,
apkManifest: ext !== "apk" || Boolean(zipEntries?.includes("AndroidManifest.xml")),
```

`artifact-validation.js:104–114`

همچنین خود فایل ZIP با امضای باینری و ساختار Central Directory تشخیص داده می‌شود؛ اما کدی برای بازکردن فایل ZIP، یافتن `test.json` داخل آن، اعتبارسنجی Schema، بررسی فیلدها یا تشخیص معنای تست وجود ندارد. برای پسوند ناشناخته نیز صریحاً سطح بررسی `transport_only` ثبت می‌شود:

```js
verificationLevel: expected ? "format_and_transport" : "transport_only"
```

`artifact-validation.js:121–133`

**نتیجه قطعی:** نقص معنایی داخل `test.json` شناسایی نمی‌شود. اگر خود `test.json` به‌صورت فایل JSON مستقل دریافت شود، فقط غیرخالی‌بودن، اندازه، UTF-8/نوع، و معتبر بودن Syntax JSON با `JSON.parse` بررسی می‌شود؛ Schema و معنا بررسی نمی‌شود. اگر `test.json` داخل ZIP باشد، در این فایل فقط اعتبار قالب و ساختار ZIP بررسی می‌شود و محتوای داخلی `test.json` اصلاً خوانده نمی‌شود.

## ۴) آیا Tracking ID و Manus Task ID در Ledger به هم متصل هستند؟

**مسیرها و توابع واقعی**

- `telegram-hub/src/state.js` — endpoint `POST /intake` داخل `HubState.fetch`، خطوط 174–202.
- `telegram-hub/src/state.js` — endpoint `POST /jobs/:jobId/dispatch` داخل `HubState.fetch`، خطوط 711–750.
- `telegram-hub/src/state.js` — endpoint `GET /jobs/:jobId/ledger` داخل `HubState.fetch`، خطوط 490–531.
- `telegram-hub/src/index.js` — تابع `reportLedger`، خطوط 526–535.

**قطعه‌کد مستندکننده**

در Intake، شناسه پیگیری SYNORA به‌عنوان `job.id` ساخته می‌شود و `taskId` ابتدا تهی است:

```js
const job = {
  id: crypto.randomUUID(),
  ...
  taskId: null,
  taskUrl: null,
  ...
};
```

`state.js:188–196`

در زمان Dispatch، Manus Task ID داخل همان Job ذخیره می‌شود و نگاشت معکوس نیز در State ثبت می‌گردد:

```js
job.taskId = String(input.taskId);
job.taskUrl = input.taskUrl ? String(input.taskUrl) : null;
...
await txn.put("task:" + job.taskId, job.id);
```

`state.js:727–737`

Ledger از مسیر `jobId`، همان Job canonical را می‌خواند و هر دو مقدار را کنار هم برمی‌گرداند:

```js
jobId: job.id,
...
taskId: job.taskId,
taskUrl: job.taskUrl,
```

`state.js:518–521`

دستور گزارش نیز با `jobId` کار می‌کند و همان Ledger را می‌خواند:

```js
const result = await stateRequest(env, "/jobs/" + jobId + "/ledger" + query);
```

`index.js:526–535`

**نتیجه دقیق:** از نظر عملی بله؛ Tracking ID واقعی در این معماری همان `job.id` است و به `taskId` در یک رکورد Job canonical متصل می‌شود. علاوه بر آن، کلید `task:<ManusTaskId>` به `job.id` نگاشت می‌شود. اما نام فیلدی به‌صورت `trackingId` در این شش فایل وجود ندارد؛ بنابراین اگر منظور از Tracking ID یک فیلد مستقل با همین نام باشد، چنین فیلدی وجود ندارد. این اتصال، اتصال `job.id ↔ taskId` است.

## ۵) چرا درخواست گزارش Task قبلی به Gemini هدایت شده است؟

**مسیرها و توابع واقعی**

- `telegram-hub/src/index.js` — تابع `reportStatus`، خطوط 606–642.
- `telegram-hub/src/index.js` — تابع `reportLedger`، خطوط 526–604.
- `telegram-hub/src/core/coordinator.js` — تابع `eligibleTextAgents`، خطوط 3–16.
- `telegram-hub/src/core/coordinator.js` — تابع `createExecutionPlan`، خطوط 32–117.
- `telegram-hub/src/index.js` — تابع `acceptRequest`، خطوط 771–787.
- `telegram-hub/src/index.js` — تابع `submitToManus`، خطوط 470–472 و 483–496.

**اول: مسیر گزارش‌دهی واقعاً Gemini نیست**

`reportStatus` پس از خواندن `job.taskId` مستقیماً جزئیات و پیام‌های همان Task را از Manus می‌گیرد:

```js
const [detail, events] = await Promise.all([
  getManusTaskDetail(env, job.taskId),
  getManusTaskMessages(env, job.taskId, { order: "desc", limit: 20 })
]);
```

`index.js:626–638`

`reportLedger` نیز فقط Ledger State را می‌خواند. در این دو تابع هیچ فراخوانی به Gemini یا `generateText("gemini", ...)` وجود ندارد.

**دوم: جایی که Gemini ممکن است وارد اجرای Task شود**

در Coordinator، عامل‌های متنی غیر-Manus ابتدا فیلتر و بر اساس اولویت مرتب می‌شوند:

```js
const TEXT_AGENT_PRIORITY = Object.freeze(["gemini", "openrouter", ...]);
...
.filter(agent => agent && agent.available === true
  && agent.id && agent.id !== "manus"
  && agent.capabilities.includes("text.generate"))
```

`coordinator.js:1–16`

برای `project.build`، اولین عامل واجد شرایط به‌عنوان `primaryReviewer` برای مرحله معماری انتخاب می‌شود:

```js
const primaryReviewer = textAgents[0]?.id || "synora";
...
task("architecture", "Prepare implementation plan", "architecture", primaryReviewer, ...)
```

`coordinator.js:51–62`

در اجرای پروژه، `acceptRequest` گروه بازبینی را Dispatch می‌کند و خروجی آن را در `executionBrief` می‌گذارد:

```js
const dispatched = await dispatchReviewGroup({
  job: saved.job,
  coordinator: plan.execution.coordinator,
  gateway: createAgentGateway(env),
  ...
});
executionBrief = dispatched.brief;
```

`index.js:771–785`

سپس این Brief به متن ارسالی به Manus ضمیمه می‌شود:

```js
const coordinatedPrompt = executionBrief
  ? projectPrompt + "\n\nSYNORA MULTI-AGENT REVIEW RESULTS:\n" + executionBrief
  : projectPrompt;
```

`index.js:470–472`

و خود Task اصلی همچنان با Manus ساخته یا به Task موجود ارسال می‌شود:

```js
if (project?.taskId) {
  await sendManusTaskMessage(env, project.taskId, taskText, ...);
} else {
  const created = await createAgentGateway(env).createTask("manus", ...);
}
```

`index.js:483–496`

**نتیجه قطعی/مشروط:** درخواست گزارش Task قبلی در مسیر `reportStatus` یا `reportLedger` به Gemini هدایت نشده است؛ این مسیرها مستقیماً Manus را می‌خوانند. اگر منظور از «گزارش قبلی Gemini» گزارشی است که قبل از اجرای پروژه دیده شده، علت کدی آن این است که در `project.build`، Gemini در صورت available بودن اولین Reviewer با اولویت است و Brief بازبینی آن به Prompt اجرای Manus افزوده می‌شود. بنابراین Gemini نقش Reviewer/Planner دارد، نه مقصد گزارش‌خوانی Task قبلی. از شش فایل مجاز، مدرکی برای اینکه خود دستور گزارش قبلی به Gemini ارسال شده باشد وجود ندارد.

## جمع‌بندی نهایی

1. اصلاح خودکار به همان Manus `taskId` ارسال می‌شود و Task جدید نمی‌سازد.
2. Quality Engine با وضعیت غیر`passed` و زیر سقف دو تلاش، مشروط به موفقیت Claim، اصلاح را فعال می‌کند.
3. `test.json` از نظر معنایی یا Schema بررسی نمی‌شود؛ JSON مستقل فقط Parse نحوی و ZIP فقط ساختاری بررسی می‌شود.
4. اتصال واقعی `job.id` به `taskId` وجود دارد؛ فیلد مستقل با نام `trackingId` وجود ندارد.
5. گزارش Task قبلی به Gemini هدایت نمی‌شود؛ Gemini فقط در برخی `project.build`ها Reviewer انتخابی است و خروجی‌اش به Prompt Manus افزوده می‌شود.
