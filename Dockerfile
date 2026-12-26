FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=7860 HF_HOME=/opt/huggingface
WORKDIR /app
COPY pyproject.toml README.md LICENSE ./
COPY src ./src
COPY examples ./examples
RUN pip install --no-cache-dir . && \
    python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')" && \
    useradd --create-home --uid 1000 app && mkdir -p /app/artifacts && \
    chown -R app:app /app/artifacts /opt/huggingface
USER app
ENV STUDYBUDDY_VECTOR_DB=/app/artifacts/studybuddy.sqlite3
EXPOSE 7860
CMD ["sh", "-c", "exec uvicorn studybuddy.api:app --host 0.0.0.0 --port ${PORT:-7860}"]
