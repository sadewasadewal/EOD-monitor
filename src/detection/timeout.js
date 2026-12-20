const TIMEOUT_LABEL = String.raw`time[\s-]?outs?`;
const COUNT_SUFFIX = String.raw`(?:count|number|qty|quantity)`;
const NUMBER = String.raw`(\d+)(?![\d.])`;

const COUNT_PATTERNS = [
  new RegExp(
    String.raw`\b${TIMEOUT_LABEL}\b(?:\s+(?:notification|event|error)s?)?\s+${COUNT_SUFFIX}\s*(?:is\s*)?[:=#-]?\s*${NUMBER}`,
    'i',
  ),
  new RegExp(
    String.raw`\b${TIMEOUT_LABEL}\b\s*(?:alert|notification|message)?\s*[:=#-]\s*${NUMBER}`,
    'i',
  ),
  new RegExp(
    String.raw`\b${COUNT_SUFFIX}\s+of\s+${TIMEOUT_LABEL}\b\s*[:=#-]?\s*${NUMBER}`,
    'i',
  ),
  new RegExp(
    String.raw`\b${NUMBER}\s+${TIMEOUT_LABEL}\b(?:\s+(?:alerts?|events?|errors?|occurred|detected|received))?(?=\s*(?:$|[.!?,;]))`,
    'i',
  ),
];

function extractTimeoutCount(message) {
  if (typeof message !== 'string') {
    throw new TypeError('message must be a string');
  }

  for (const pattern of COUNT_PATTERNS) {
    const match = pattern.exec(message);
    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}

function detectTimeoutAlert(message) {
  const count = extractTimeoutCount(message);
  if (count === null) {
    return null;
  }

  return {
    count,
    shouldAlarm: count >= 10,
  };
}

module.exports = { detectTimeoutAlert, extractTimeoutCount };
