const MAX_ARTIFACTS = 10;

function clean(value, max = 180) {
  return String(value || "").replace(/[\\r\\n]+/g, " ").trim().slice(0, max);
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
    deliveryFailures: Array.isArray(input.deliveryFailures) ? input.deliveryFailures.slice(0, MAX_ARTIFACTS).map(item => ({
      fileName: clean(item?.fileName || "output", 120),
      reason: clean(item?.reason || "unknown")
    })) : [],
    checks,
    warnings: [...new Set(warnings)].slice(0, 10)
  };
}
