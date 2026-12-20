const { spawn } = require('node:child_process');
const path = require('node:path');

const EXTRACTOR_PATH = path.join(__dirname, 'extractor.py');

function runExtractor(imagePath, options = {}) {
  if (typeof imagePath !== 'string' || imagePath.trim() === '') {
    return Promise.reject(new TypeError('imagePath must be a non-empty string'));
  }

  const isWindows = process.platform === 'win32';
  const pythonExecutable =
    options.pythonExecutable ||
    process.env.PYTHON_EXECUTABLE ||
    (isWindows ? 'py' : 'python3');
  const pythonArgs =
    options.pythonArgs || (isWindows ? ['-3'] : []);
  const child = spawn(
    pythonExecutable,
    [...pythonArgs, EXTRACTOR_PATH, path.resolve(imagePath)],
    {
      windowsHide: true,
      env: process.env,
    },
  );

  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  return new Promise((resolve, reject) => {
    child.once('error', (error) => {
      reject(new Error(`Could not start Python OCR process: ${error.message}`));
    });
    child.once('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `OCR process exited with code ${code}: ${stderr.trim() || 'no error details'}`,
          ),
        );
        return;
      }

      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(new Error(`OCR process returned invalid JSON: ${error.message}`));
      }
    });
  });
}

module.exports = { runExtractor };
