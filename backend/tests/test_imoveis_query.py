import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.routes.imoveis import (
    _consultar_imoveis_com_midias,
    buscar_imovel_por_id,
)
from app import create_app
import app.routes.imoveis as imoveis_routes


class FakeCursor:
    def __init__(self, rows):
        self.rows = rows
        self.queries = []

    def execute(self, query, parameters=()):
        self.queries.append((query, parameters))

    def fetchall(self):
        return self.rows


def property_row(property_id, media_id=None, path=None, primary=0, order=0):
    return {
        "id": property_id,
        "codigo": f"AR-{property_id}",
        "titulo": f"Imóvel {property_id}",
        "descricao": "Descrição",
        "id_categoria": 1,
        "categoria": "Casa",
        "id_finalidade": 1,
        "finalidade": "Venda",
        "preco": 100000,
        "valorCondominio": None,
        "valorIptu": None,
        "area": None,
        "areaConstruida": None,
        "quartos": 2,
        "suites": 0,
        "banheiros": 1,
        "vagas": 1,
        "status": "disponivel",
        "statusPublicacao": "publicado",
        "aceitaFinanciamento": 1,
        "aceitaPermuta": 0,
        "cep": None,
        "logradouro": None,
        "numero": None,
        "complemento": None,
        "bairro": None,
        "cidade": "Campinas",
        "estado": "SP",
        "pais": "Brasil",
        "referencia": None,
        "destaque": 0,
        "midia_id": media_id,
        "midia_caminho": path,
        "midia_imagem_principal": primary,
        "midia_ordem_exibicao": order,
    }


class PropertyMediaQueryTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.context = self.app.test_request_context("http://example.test/")
        self.context.push()
        self.addCleanup(self.context.pop)

    def test_detail_loads_property_and_photos_with_one_query(self):
        cursor = FakeCursor([
            property_row(7, 11, "/api/uploads/imoveis/cover.webp", 1, 0),
            property_row(7, 12, "/api/uploads/imoveis/room.webp", 0, 1),
        ])

        property_data = buscar_imovel_por_id(cursor, 7)

        self.assertEqual(len(cursor.queries), 1)
        self.assertEqual(cursor.queries[0][1], (7,))
        self.assertIn("WHERE i.id_imovel = %s", cursor.queries[0][0])
        self.assertNotIn("{where}", cursor.queries[0][0])
        self.assertEqual(len(property_data["fotos"]), 2)
        self.assertTrue(property_data["fotos"][0]["imagem_principal"])
        self.assertEqual(
            property_data["imagemPrincipal"],
            property_data["fotos"][0]["url"],
        )

    def test_admin_listing_groups_all_properties_from_one_query(self):
        cursor = FakeCursor([
            property_row(8, 21, "/api/uploads/imoveis/eight.webp", 1, 0),
            property_row(7, 11, "/api/uploads/imoveis/seven.webp", 1, 0),
            property_row(8, 22, "/api/uploads/imoveis/eight-room.webp", 0, 1),
        ])

        properties = _consultar_imoveis_com_midias(
            cursor,
            ordenar_por_criacao=True,
        )

        self.assertEqual(len(cursor.queries), 1)
        self.assertEqual(cursor.queries[0][1], ())
        self.assertIn("LEFT JOIN tbl_midias_imoveis", cursor.queries[0][0])
        self.assertNotIn("{where}", cursor.queries[0][0])
        self.assertEqual([item["id"] for item in properties], [8, 7])
        self.assertEqual(len(properties[0]["fotos"]), 2)
        self.assertEqual(len(properties[1]["fotos"]), 1)

    def test_public_detail_uses_short_cache_only_for_published_property(self):
        app = create_app()
        property_data = {
            "id": 7,
            "codigo": "AR-7",
            "titulo": "Imóvel 7",
            "status": "disponivel",
            "statusPublicacao": "publicado",
        }

        with (
            patch.object(imoveis_routes, "conectar", return_value=object()),
            patch.object(imoveis_routes, "cursor_com_tempo", return_value=object()),
            patch.object(imoveis_routes, "buscar_imovel_por_id", return_value=property_data),
            patch.object(imoveis_routes, "fechar_recursos"),
        ):
            response = app.test_client().get("/api/imoveis/7")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.headers["Cache-Control"],
            "public, max-age=30, stale-while-revalidate=120",
        )
        self.assertNotIn("codigo", response.get_json()["imovel"])

    def test_public_highlights_use_one_query_and_cache_headers(self):
        cursor = FakeCursor([])

        with (
            patch.object(imoveis_routes, "conectar", return_value=object()),
            patch.object(imoveis_routes, "cursor_com_tempo", return_value=cursor),
            patch.object(imoveis_routes, "fechar_recursos"),
        ):
            response = create_app().test_client().get("/api/imoveis/destaques")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), [])
        self.assertEqual(len(cursor.queries), 1)
        self.assertEqual(
            response.headers["Cache-Control"],
            "public, max-age=30, stale-while-revalidate=120",
        )
