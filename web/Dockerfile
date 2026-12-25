# The staff and member pages: built once, then served by nginx with the settings in server/site.conf.
# Build it with this folder as the context. VITE_API_URL is the address of the server; PREVIOUS_SITE_URL is the address
# the pages are online at, so that files of the release before stay reachable for tabs that are still open.
FROM node:22-alpine AS build
WORKDIR /web
ARG VITE_API_URL PREVIOUS_SITE_URL RENDER_GIT_COMMIT
ENV VITE_API_URL=$VITE_API_URL PREVIOUS_SITE_URL=$PREVIOUS_SITE_URL SOURCE_COMMIT=$RENDER_GIT_COMMIT
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY server/site.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1/up >/dev/null || exit 1
