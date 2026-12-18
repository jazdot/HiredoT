FROM python:3.12-slim
WORKDIR /app

RUN python3 -c "import urllib.request, tarfile, shutil, glob; urllib.request.urlretrieve('https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-unknown-linux-musl.tar.xz', '/tmp/typst.tar.xz'); tf = tarfile.open('/tmp/typst.tar.xz', 'r:xz'); tf.extractall('/tmp/typst_ex'); shutil.copy2(glob.glob('/tmp/typst_ex/*/typst')[0], '/usr/local/bin/typst'); shutil.rmtree('/tmp/typst_ex')" && \
    rm -f /tmp/typst.tar.xz && chmod +x /usr/local/bin/typst && typst --version

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

COPY vendor/jobspy /app/vendor/jobspy
COPY services/api /app/services/api
COPY scripts /app/scripts

WORKDIR /app/services/api
RUN uv sync --no-dev && mkdir -p /app/storage/resumes

ENV PATH="/app/services/api/.venv/bin:$PATH"
ENV PDF_STORAGE_DIR="/app/storage/resumes"
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
