function createDuplicateChecker() {
  const seenKeys = new Set();

  return {
    checkAndRemember(eventKey) {
      if (typeof eventKey !== 'string' || eventKey.trim() === '') {
        throw new TypeError('eventKey must be a non-empty string');
      }

      const key = eventKey.trim();
      if (seenKeys.has(key)) {
        return true;
      }

      seenKeys.add(key);
      return false;
    },
  };
}

module.exports = { createDuplicateChecker };
