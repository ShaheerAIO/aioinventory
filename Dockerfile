# AIO Inventory on AWS — one container: the web app, the data API and the former
# Cloud Functions. Build: docker build -t aio-inventory .  (see AWS-SETUP.md)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app

# Amazon RDS certificate authorities, so the database connection is verified (DB_SSL_CA)
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/rds-ca.pem
RUN chmod 644 /app/rds-ca.pem

COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev
COPY functions/package.json functions/package-lock.json functions/
RUN cd functions && npm ci --omit=dev

COPY index.html ./
COPY js js
COPY css css
COPY assets assets
COPY functions/*.js functions/
COPY server server

USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
