# Company X Connector image: the Connector Runtime base image plus this integration at /app/integration.
# Build after `npm run build`, from this directory:
#   docker build --build-arg CONNECTOR_BASE_IMAGE=assistant-connector-runtime:<version> -t assistant-company-x-runtime .
ARG CONNECTOR_BASE_IMAGE=assistant-connector-runtime:local
FROM ${CONNECTOR_BASE_IMAGE}
# The SDK comes from the base image (peer dependency); this integration has no other runtime dependencies.
COPY --chown=root:root dist/ /app/integration/
COPY --chown=root:root package.json /app/integration/package.json
USER root
# Readable by the runtime user and writable by nobody, whatever modes the build context had.
RUN chmod -R a=rX /app/integration
USER node
