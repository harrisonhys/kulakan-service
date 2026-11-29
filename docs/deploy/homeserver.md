# Deploy ke homeserver

Lokasi: `~/services/kulakan-service/` (`app/` source, `docker-compose.yml`, `.env` chmod 600). Container listen di `127.0.0.1:3022`, data di volume `kulakan-service_kulakan-data`.

## Update
```bash
COPYFILE_DISABLE=1 tar --exclude=node_modules --exclude=dist --exclude=./data --exclude=.git \
  --exclude='.env' --exclude='.env.*' --exclude='*.sqlite*' --exclude=.DS_Store -czf - . \
  | ssh ssh.nxt.my.id 'tar -xzf - -C ~/services/kulakan-service/app'
ssh ssh.nxt.my.id 'cd ~/services/kulakan-service && docker compose build && docker compose up -d'
```
Jangan pakai `--exclude=docs` (bsdtar ikut membuang `src/modules/docs`).

## Cloudflare Tunnel (butuh sudo)
Tambahkan sebelum `http_status:404` di `/etc/cloudflared/config.yml`:
```yaml
- hostname: kulakan.nxt.my.id
  service: http://localhost:3022
```
Lalu `sudo systemctl restart cloudflared` dan buat DNS CNAME `kulakan` (proxied) ke tunnel.
