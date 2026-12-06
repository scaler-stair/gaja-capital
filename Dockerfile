# Gaja Capital Board Intelligence: the app image (linux/amd64), built by CI for every commit on main
# and run on the Lightsail servers (deploy/). It also runs on AWS ECS Fargate (infra/).
# One image, two uses: `node setup.cjs` prepares the database, `node server.js` runs the app.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build \
 && npx esbuild scripts/setup.ts --bundle --platform=node --format=cjs --target=node24 \
      --external:pg-native --external:pg-cloudflare --outfile=dist/setup.cjs

FROM node:24-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DB_SSL_CA_FILE=/app/certs/rds-global-bundle.pem
# Amazon's certificate bundle for RDS, so the database's TLS certificate is verified, not just used.
RUN mkdir -p /app/certs
ADD --chmod=444 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/db ./db
COPY --from=build /app/dist/setup.cjs ./setup.cjs
# The commit this image was built from: in the image label the server records after a healthy start,
# and in /api/health for requests from inside the server only.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
# Never root: the process cannot write to the image or install anything.
USER node
EXPOSE 3000
CMD ["node", "server.js"]
