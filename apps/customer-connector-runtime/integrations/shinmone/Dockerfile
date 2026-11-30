# Temporary (Feature 017 Phase 0–4): builds the Shinmone Connector image on top of the Connector Runtime
# base image. Removed when Shinmone moves to its own repository (T025).
# Build context: repository root.  docker build -f apps/customer-connector-runtime/integrations/shinmone/Dockerfile \
#   --build-arg CONNECTOR_BASE_IMAGE=assistant-connector-runtime:<tag> .
ARG CONNECTOR_BASE_IMAGE=assistant-connector-runtime:local

FROM node:22.23.4-alpine3.24@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/internal-identity-contract/package.json packages/internal-identity-contract/package.json
COPY packages/connector-runtime-contract/package.json packages/connector-runtime-contract/package.json
RUN npm ci
COPY packages/connector-runtime-contract/tsconfig.json packages/connector-runtime-contract/tsconfig.json
COPY packages/connector-runtime-contract/src packages/connector-runtime-contract/src
COPY apps/customer-connector-runtime/package.json apps/customer-connector-runtime/nest-cli.json apps/customer-connector-runtime/tsconfig.json \
     apps/customer-connector-runtime/tsconfig.integrations.json ./apps/customer-connector-runtime/
COPY apps/customer-connector-runtime/src ./apps/customer-connector-runtime/src
COPY apps/customer-connector-runtime/integrations/shinmone ./apps/customer-connector-runtime/integrations/shinmone
RUN npm --prefix packages/connector-runtime-contract run build \
    && npm --prefix apps/customer-connector-runtime run build \
    && mkdir /integration \
    && cp apps/customer-connector-runtime/dist/integrations/shinmone/*.js \
          apps/customer-connector-runtime/dist/integrations/shinmone/kpistats-six-metric.demo.manifest.json \
          apps/customer-connector-runtime/integrations/shinmone/connector.package.json /integration/ \
    && mv /integration/connector.package.json /integration/package.json \
    && cd /integration && npm install --omit=dev --legacy-peer-deps --no-package-lock --no-audit --no-fund

FROM ${CONNECTOR_BASE_IMAGE}
COPY --from=build --chown=root:root /integration /app/integration
USER root
RUN chmod -R a-w /app/integration
USER node
