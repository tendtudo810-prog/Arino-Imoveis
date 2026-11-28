
from app import create_app

# Cria a aplicação Flask
app = create_app()

# Inicia o servidor
if __name__ == "__main__":
    app.run(debug=True)
