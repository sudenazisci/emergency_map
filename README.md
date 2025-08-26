## İçindekiler
- `docker-compose.yml` – Uygulama (API) + PostGIS DB
- `Dockerfile` – Node.js image
- `server.js`, `package.json`, `public/` – Uygulama kaynakları
- `docker/db-init/01-postgis.sql` – Uzantılar (postgis/pgcrypto/citext)
- `docker/db-init/02-schema.sql` – Tablo şemaları
- `.env.example` –  örnek ortam dosyası,değiştirilebilir.

---

## Gereksinimler
- Docker Desktop 

### Çalıştırmak içim
docker compose up --build
