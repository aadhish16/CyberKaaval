# CyberKaaval web UI: static build served by nginx, which also proxies /api to the backend.
# Untested on the build machine: Docker was not installed there.
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Leave VITE_API_BASE empty to call the API on the same origin (through the nginx proxy below).
ARG VITE_API_BASE=""
ENV VITE_API_BASE=$VITE_API_BASE
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 80
