function qrToMatrix(qr) {
  let matrix;
  require('qrcode-terminal').generate(qr, (output) => {
    const cell = /\u001b\[(40|47)m  \u001b\[0m/g;
    matrix = output
      .split('\n')
      .map((row) =>
        Array.from(row.matchAll(cell), (match) => match[1] === '40'),
      )
      .filter((row) => row.length > 0);
  });
  if (
    !matrix?.length ||
    matrix.some((row) => row.length !== matrix[0].length)
  ) {
    throw new Error('Could not render the WhatsApp QR code.');
  }
  return matrix;
}

module.exports = { qrToMatrix };
