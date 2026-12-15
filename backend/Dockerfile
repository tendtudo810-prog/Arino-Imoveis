
FROM python:3.13-slim

# Define o diretório de trabalho
WORKDIR /app

# Evita arquivos .pyc e mantém logs visíveis
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# Instala as dependências
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copia o código do backend
COPY . .

# Inicia o servidor Flask com Gunicorn
CMD ["sh", "-c", "gunicorn run:app --bind 0.0.0.0:${PORT:-3000} --workers 1 --worker-class gthread --threads 4"]
