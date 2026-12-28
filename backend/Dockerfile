# CyberKaaval API (FastAPI). Untested on the build machine: Docker was not installed there.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    FRONTEND_DIST=""

WORKDIR /app

# Tamil-capable fonts for the PDF renderer (Chromium via Playwright)
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-noto-core fonts-noto-ui-core \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install -r requirements.txt \
 && python -m playwright install --with-deps chromium

COPY . .

RUN useradd --create-home --uid 10001 ck && mkdir -p /app/data && chown -R ck /app/data /ms-playwright
USER ck

EXPOSE 8000
# Seeding is idempotent: it creates the fictional demo accounts and sample cases only if missing.
CMD ["sh", "-c", "python -m scripts.seed && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
