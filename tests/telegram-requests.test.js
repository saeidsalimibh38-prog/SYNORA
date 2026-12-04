import test from "node:test";
import assert from "node:assert/strict";
import { formatTelegramBridgeRequests, formatTelegramBridgeIssue, matchTelegramBridgeIssue, buildTelegramBridgeManusPrompt, getTelegramBridgeLifecycle, classifyTelegramRequest } from "../src/worker.js";
test("inbox filters to open SYNORA bridge issues", () => {
 const out=formatTelegramBridgeRequests([{number:79,title:"[SYNORA-TELEGRAM] روزکار",state:"open"},{number:4,title:"ordinary",state:"open"},{number:5,title:"[SYNORA-TELEGRAM] closed",state:"closed"},{number:80,title:"[SYNORA-TELEGRAM] PR",state:"open",pull_request:{}}]);
 assert.match(out,/#79/); assert.doesNotMatch(out,/#4|#5|#80/);
});
test("inbox is capped at eight", () => {
 const out=formatTelegramBridgeRequests(Array.from({length:12},(_,i)=>({number:i+1,title:"[SYNORA-TELEGRAM] task "+i,state:"open"})));
 assert.match(out,/#8/); assert.doesNotMatch(out,/#9/);
});
test("issue status shows latest comment", () => {
 const out=formatTelegramBridgeIssue({number:79,title:"[SYNORA-TELEGRAM] روزکار",state:"open",html_url:"https://github.com/example/79"},[{body:"old"},{body:"<!-- marker -->\nپاسخ جدید Manus"}]);
 assert.match(out,/#79/); assert.match(out,/تعداد پیام‌ها: 2/); assert.match(out,/پاسخ جدید Manus/);
});

test("issue matcher finds a request by its title words", () => {
 const issues=[{number:79,title:"[SYNORA-TELEGRAM] پروژه روزکار",body:"ساخت برنامه مدیریت کارها"},{number:78,title:"[SYNORA-TELEGRAM] اتصال پل",body:"تست اتصال"}];
 const result=matchTelegramBridgeIssue(issues,"روزکار");
 assert.equal(result.issue.number,79);
});
test("issue matcher reports ambiguous equal matches", () => {
 const issues=[{number:79,title:"[SYNORA-TELEGRAM] پروژه روزکار"},{number:80,title:"[SYNORA-TELEGRAM] پروژه روزکار"}];
 const result=matchTelegramBridgeIssue(issues,"روزکار");
 assert.equal(result.issue,null); assert.equal(result.matches.length,2);
});

test("issue matcher can find project names mentioned only in Manus comments", () => {
 const issues=[{number:79,title:"[SYNORA-TELEGRAM] یک برنامه مدیریت کارهای روزانه",body:"ساخت برنامه با رابط فارسی\\nپروژه روزکار ساخته و بررسی شد."}];
 const result=matchTelegramBridgeIssue(issues,"روزکار");
 assert.equal(result.issue.number,79);
});

test("bridge prompt requires real downloadable file attachments", () => {
 const prompt=buildTelegramBridgeManusPrompt("یک پروژه بساز و ZIP تحویل بده");
 assert.match(prompt,/پیوست واقعی/);
 assert.match(prompt,/attachments/);
 assert.match(prompt,/فقط مسیر محلی/);
 assert.match(prompt,/ZIP، APK، TXT، JSON، LOG/);
 assert.match(prompt,/تصویرهای PNG\/JPG\/WebP/);
 assert.match(prompt,/attachments همین وظیفه/);
 assert.ok(prompt.startsWith("یک پروژه بساز و ZIP تحویل بده"));
 assert.throws(() => buildTelegramBridgeManusPrompt("  "), /Invalid Telegram bridge prompt/);
});

test("bridge lifecycle distinguishes verified artifact delivery from text-only completion", () => {
 const delivered=getTelegramBridgeLifecycle({status:"completed",telegram_delivered:true,artifact_expected:true,artifact_verified:true,telegram_delivered_file_ids:["abc","def"]});
 assert.equal(delivered.state,"completed"); assert.equal(delivered.delivered_files,2); assert.equal(delivered.artifact_verified,true);
 const withImage=getTelegramBridgeLifecycle({status:"completed",telegram_delivered:true,artifact_expected:true,artifact_verified:true,telegram_delivered_file_ids:["zip"],telegram_delivered_image_ids:["image"]});
 assert.equal(withImage.delivered_files,2);
 const missing=getTelegramBridgeLifecycle({status:"completed_text_only",telegram_delivered:true,artifact_expected:true,artifact_verified:false});
 assert.equal(missing.state,"completed_text_only");
 assert.match(missing.label,/فایل مورد انتظار تأیید نشده/);
 const failed=getTelegramBridgeLifecycle({status:"delivery_failed",telegram_last_error:"Telegram unavailable"});
 assert.equal(failed.state,"delivery_failed"); assert.equal(failed.last_error,"Telegram unavailable");
});

test("ordinary Telegram image-generation requests route directly to Manus", () => {
 const result=classifyTelegramRequest("یک تصویر واقع‌گرایانه از گربه خاکستری در برف بساز");
 assert.equal(result.provider_id,"manus");
 assert.match(result.reason,/کار اجرایی/);
});
test("ordinary short text questions keep automatic Gemini routing", () => {
 const result=classifyTelegramRequest("سلام، حالت چطوره؟");
 assert.equal(result.provider_id,"gemini");
});

test("ordinary Telegram video-generation requests route directly to Manus", () => {
 const result=classifyTelegramRequest("یک ویدیوی واقع‌گرایانه از حرکت آرام ابرها روی کوهستان بساز");
 assert.equal(result.provider_id,"manus");
 assert.match(result.reason,/کار اجرایی/);
});
