FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    chromium \
    python3 \
    python3-venv \
    tesseract-ocr \
    xauth \
    xvfb \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY requirements.txt ./
RUN python3 -m venv /opt/ocr-venv \
  && /opt/ocr-venv/bin/pip install --no-cache-dir --disable-pip-version-check -r requirements.txt

COPY . .
RUN mkdir -p data logs screenshots

ENV NODE_ENV=production \
  PYTHON_EXECUTABLE=/opt/ocr-venv/bin/python \
  TESSERACT_CMD=/usr/bin/tesseract \
  BROWSER_EXECUTABLE_PATH=/usr/bin/chromium \
  BROWSER_HEADLESS=false \
  HOST_ALARM_BRIDGE=true

CMD ["xvfb-run", "--auto-servernum", "--server-args=-screen 0 1280x800x24", "node", "src/index.js"]
