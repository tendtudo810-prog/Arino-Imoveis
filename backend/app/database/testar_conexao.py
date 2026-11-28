from connection import conectar

conexao = conectar()

if conexao:
    print("Teste concluído com sucesso!")
    conexao.close()
    print("Conexão encerrada.")
else:
    print("Não foi possível conectar ao banco.")