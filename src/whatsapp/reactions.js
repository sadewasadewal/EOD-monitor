async function reactToSuccessfulScreenshot(message, reaction) {
  if (reaction !== '👍') {
    throw new Error('Only the approved success reaction is supported');
  }
  await message.react(reaction);
}

module.exports = { reactToSuccessfulScreenshot };
