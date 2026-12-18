FROM python:3.12-slim
WORKDIR /app

# Download static Typst binary and official Inter TTF fonts via built-in Python HTTPS
RUN python3 -c "import urllib.request, tarfile, zipfile, shutil, glob, os; \
  urllib.request.urlretrieve('https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-unknown-linux-musl.tar.xz', '/tmp/typst.tar.xz'); \
  tf = tarfile.open('/tmp/typst.tar.xz', 'r:xz'); tf.extractall('/tmp/typst_ex'); \
  shutil.copy2(glob.glob('/tmp/typst_ex/*/typst')[0], '/usr/local/bin/typst'); \
  shutil.rmtree('/tmp/typst_ex'); os.remove('/tmp/typst.tar.xz'); \
  urllib.request.urlretrieve('https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip', '/tmp/inter.zip'); \
  os.makedirs('/usr/local/share/fonts/inter', exist_ok=True); \
  zf = zipfile.ZipFile('/tmp/inter.zip'); \
  [open(f'/usr/local/share/fonts/inter/{os.path.basename(n)}', 'wb').write(zf.read(n)) for n in zf.namelist() if n.startswith('extras/ttf/Inter-') and n.endswith('.ttf')]; \
  os.remove('/tmp/inter.zip')" && \
  chmod +x /usr/local/bin/typst && typst --version

ENV TYPST_FONT_PATHS="/usr/local/share/fonts/inter"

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
