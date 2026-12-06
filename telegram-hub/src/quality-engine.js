const MAX_ARTIFACTS = 10;

function clean(value, max = 180) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

/**
 * Deterministic quality gate for completed agent executions.
 * It only reports evidence supplied by the download/archive/delivery pipeline;
 * it never claims that source code was compiled or tests were run without logs.
 */
export function evaluateExecutionQuality(input = {}) {
  const artifacts = Array.isArray(input.artifacts) ? input.artifacts.slice(0, MAX_ARTIFACTS) : [];
  const received = Math.max(0, Math.min(MAX_ARTIFACTS,
    Number.isFinite(Number(input.receivedArtifactCount)) ? Number(input.receivedArtifactCount) : artifacts.length));
  const resultTextPresent = Boolean(clean(input.resultText, 12000));
  const expectsArtifact = Boolean(input.expectsArtifact);
  const warnings = [];
  const artifactReview = input.artifactReview && typeof input.artifactReview === "object" ? input.artifactReview : null;
  const checks = {
    resultTextPresent,
    expectedArtifactPresent: !expectsArtifact || received > 0,
    artifactCountConsistent: received === artifacts.length,
    allArtifactsValidated: artifacts.length > 0
      ? artifacts.every(item => item.validation?.ok === true) : !expectsArtifact,
    allArtifactsArchived: artifacts.length > 0
      ? artifacts.every(item => item.archived === true) : !expectsArtifact,
    allArtifactsDelivered: input.deliveryRequired === false || (artifacts.length > 0
      ? artifacts.every(item => item.delivered === true) : !expectsArtifact),
    noArchiveError: !input.archiveError,
    archiveIntegrity: artifacts.length === 0 ? !expectsArtifact : input.archiveVerified === true,
    noDeliveryFailures: !Array.isArray(input.deliveryFailures) || input.deliveryFailures.length === 0
  };

  if (artifactReview && artifactReview.status === "completed" && artifactReview.decision === "revise") {
    warnings.push("داور مستقل ایراد محتوایی مهمی در خروجی شناسایی کرد؛ اصلاح خودکار لازم است.");
    for (const finding of (Array.isArray(artifactReview.findings) ? artifactReview.findings : []).filter(item => ["critical","major"].includes(item.severity)).slice(0, 5)) {
      warnings.push("بازبینی محتوایی " + clean(finding.file || "فایل خروجی", 80) + ": " + clean(finding.issue, 180)
        + (finding.requiredChange ? "؛ اصلاح لازم: " + clean(finding.requiredChange, 180) : ""));
    }
  } else if (artifactReview && ["skipped","unparseable"].includes(artifactReview.status)) {
    warnings.push("بازبینی محتوایی مستقل کامل نشد: " + clean(artifactReview.summary || artifactReview.status, 180));
  } else if (artifactReview && artifactReview.status === "completed" && artifactReview.decision === "insufficient_evidence") {
    warnings.push("داور مستقل برای تأیید محتوای فایل شواهد کافی نداشت.");
  }
  if (!resultTextPresent && received === 0) warnings.push("نه متن نتیجه دریافت شد و نه فایل خروجی.");
  if (expectsArtifact && received === 0) warnings.push("فایل خروجی مورد انتظار بود اما هیچ پیوستی از عامل دریافت نشد.");
  if (received !== artifacts.length) warnings.push("تعداد فایل‌های دریافتی با تعداد فایل‌های ارزیابی‌شده یکسان نیست.");
  for (const artifact of artifacts) {
    const name = clean(artifact.fileName || "output", 120);
    if (artifact.validation?.ok !== true) warnings.push("اعتبارسنجی فایل " + name + " موفق نبود.");
    if (artifact.archived !== true) warnings.push("آرشیو تأییدشده برای فایل " + name + " موجود نیست.");
    if (input.deliveryRequired !== false && artifact.delivered !== true) warnings.push("تحویل تلگرام فایل " + name + " تأیید نشد.");
    if (artifact.deliveryFailure) warnings.push("خطای تحویل " + name + ": " + clean(artifact.deliveryFailure));
  }
  if (input.archiveError) warnings.push("آرشیو GitHub تأیید نشد: " + clean(input.archiveError));
  if (artifacts.length > 0 && input.archiveVerified !== true) warnings.push("یکپارچگی کلی آرشیو GitHub تأیید نشد.");
  for (const artifact of artifacts) {
    if (artifact.validation?.verificationLevel === "transport_only") warnings.push("ساختار داخلی فایل " + clean(artifact.fileName || "output", 120) + " به‌صورت تخصصی بررسی نشده است.");
    for (const warning of (Array.isArray(artifact.validation?.warnings) ? artifact.validation.warnings : []).slice(0, 2)) {
      warnings.push(clean(warning, 200));
    }
  }
  if (Array.isArray(input.deliveryFailures)) {
    for (const failure of input.deliveryFailures.slice(0, MAX_ARTIFACTS)) {
      if (!artifacts.some(item => clean(item.fileName || "output", 120) === clean(failure?.fileName || "output", 120))) {
        warnings.push("خطای تحویل ثبت شد: " + clean(failure?.fileName || "output") + " — " + clean(failure?.reason));
      }
    }
  }

  // An expected artifact that was received but could not be validated (including
  // a missing validation result after an archive-stage exception) is a hard
  // failure. It must enter the same-task correction loop, never a soft success.
  const hardFailure = (!resultTextPresent && received === 0)
    || (expectsArtifact && received > 0 && artifacts.some(item => item.validation?.ok !== true))
    || artifacts.some(item => item.validation?.ok === false);
  const status = hardFailure ? "failed" : warnings.length ? "warning" : "passed";
  return {
    status,
    checkedAt: Number(input.checkedAt) || Date.now(),
    expectedArtifacts: expectsArtifact,
    receivedArtifacts: received,
    validatedArtifacts: artifacts.filter(item => item.validation?.ok === true).length,
    archiveVerified: artifacts.length === 0 ? !expectsArtifact : artifacts.every(item => item.archived === true),
    telegramDelivered: artifacts.filter(item => item.delivered === true).length,
    artifactError: clean(input.archiveError, 180) || null,
    artifactReview: artifactReview ? {
      status: clean(artifactReview.status, 40), decision: clean(artifactReview.decision, 40),
      provider: clean(artifactReview.provider, 80), model: clean(artifactReview.model, 120),
      summary: clean(artifactReview.summary, 800),
      findings: Array.isArray(artifactReview.findings) ? artifactReview.findings.slice(0, MAX_ARTIFACTS).map(item => ({
        file: clean(item?.file || "output", 120),
        severity: clean(item?.severity || "unknown", 20),
        issue: clean(item?.issue || "", 300),
        requiredChange: clean(item?.requiredChange || "", 300)
      })) : [],
      output: clean(artifactReview.output, 5000)
    } : null,
    artifactEvidence: artifacts.map(item => ({
      fileName: clean(item.fileName || "output", 120),
      sha256: clean(item.validation?.sha256 || "", 64),
      sizeBytes: Math.max(0, Number(item.validation?.sizeBytes) || 0),
      verificationLevel: clean(item.validation?.verificationLevel || "unknown", 60),
      contentReviewable: Boolean(item.validation?.contentReviewable),
      contentReviewReason: clean(item.validation?.contentReviewReason || "", 100),
      checks: item.validation?.checks && typeof item.validation.checks === "object"
        ? Object.fromEntries(Object.entries(item.validation.checks).slice(0, 20).map(([key, value]) => [clean(key, 60), Boolean(value)]))
        : {}
    })).slice(0, MAX_ARTIFACTS),
    deliveryFailures: Array.isArray(input.deliveryFailures) ? input.deliveryFailures.slice(0, MAX_ARTIFACTS).map(item => ({
      fileName: clean(item?.fileName || "output", 120),
      reason: clean(item?.reason || "unknown")
    })) : [],
    checks,
    warnings: [...new Set(warnings)].slice(0, 10)
  };
}

/**
 * Text responses can be structurally checked, but must not be called verified
 * unless an independent reviewer actually ran. A second-model review is
 * recorded as "reviewed", never as proof of factual correctness.
 */
export function evaluateTextResponseQuality(input = {}) {
  const resultText = String(input.resultText || "").trim();
  const responsePresent = resultText.length > 0;
  const review = input.independentReview && typeof input.independentReview === "object"
    ? input.independentReview : null;
  const reviewCompleted = review?.status === "completed"
    && Boolean(String(review.provider || "").trim())
    && Boolean(String(review.output || "").trim());
  const warnings = [];
  if (!responsePresent) warnings.push("مدل پاسخ متنی غیرخالی تحویل نداد.");
  if (!reviewCompleted) warnings.push("بازبینی مستقل توسط عامل دوم در این اجرا انجام نشد.");
  else warnings.push("بازبینی مدل دوم انجام شد؛ این بررسی به‌تنهایی صحت factual ادعاها را اثبات نمی‌کند.");
  return {
    kind: "text_response",
    status: !responsePresent ? "failed" : reviewCompleted ? "reviewed" : "unverified",
    verificationLevel: reviewCompleted ? "independent_model_review" : "structural_only",
    checkedAt: Number(input.checkedAt) || Date.now(),
    checks: { responsePresent, independentReviewCompleted: reviewCompleted },
    independentReview: reviewCompleted ? {
      status: "completed",
      provider: String(review.provider).slice(0, 80),
      model: String(review.model || "").slice(0, 120),
      output: String(review.output).slice(0, 5000),
      detail: String(review.detail || "").slice(0, 300)
    } : {
      status: String(review?.status || "not_run").slice(0, 40),
      provider: String(review?.provider || "").slice(0, 80),
      model: String(review?.model || "").slice(0, 120),
      output: "",
      detail: String(review?.detail || "No independent reviewer was executed.").slice(0, 300)
    },
    warnings
  };
}
