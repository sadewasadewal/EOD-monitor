const OBSERVATION_PATTERN = /\bobservations?\b/i;

function detectObservationAlert(message) {
  if (typeof message !== 'string') {
    throw new TypeError('message must be a string');
  }

  return OBSERVATION_PATTERN.test(message);
}

module.exports = { detectObservationAlert };
