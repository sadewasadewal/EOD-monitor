function parseErrorCount(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }

  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const count = Number(value.trim());
    return Number.isSafeInteger(count) ? count : null;
  }

  return null;
}

function classifyScreenshot({ errorProcessCount, ocrError } = {}) {
  if (ocrError) {
    return {
      status: 'review',
      reason: 'ocr_failure',
      reaction: null,
      alarm: 'review',
      saveScreenshot: true,
    };
  }

  const count = parseErrorCount(errorProcessCount);
  if (count === null) {
    return {
      status: 'review',
      reason: 'missing_or_invalid_error_count',
      reaction: null,
      alarm: 'review',
      saveScreenshot: true,
    };
  }

  if (count === 0) {
    return {
      status: 'success',
      errorProcessCount: count,
      reaction: '👍',
      alarm: null,
      saveScreenshot: false,
    };
  }

  return {
    status: 'error',
    errorProcessCount: count,
    reaction: null,
    alarm: 'error',
    saveScreenshot: true,
  };
}

module.exports = { classifyScreenshot };
