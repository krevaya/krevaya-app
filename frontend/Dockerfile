# syntax=docker/dockerfile:1
# the build output is plain static files, so build on the host's platform even when the
# image is for another one (much faster than building under emulation)
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend .
COPY LICENSE CREDITS.md /src/
COPY backend/app/content/font_files /src/backend/app/content/font_files
RUN npm run build

FROM nginx:1.29-alpine
# both end up in site.conf.template when the container starts; the third makes the
# image put the container's DNS servers in NGINX_LOCAL_RESOLVERS for the template
ENV API_UPSTREAM=server:8000 \
    WEB_LISTEN=8460 \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY frontend/site.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/frontend/dist /usr/share/nginx/html
EXPOSE 8460
