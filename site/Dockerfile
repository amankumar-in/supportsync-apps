# The public website. Build it with this folder as the context. The settings are listed in README.md.
FROM node:22-alpine AS build
WORKDIR /site
ARG COMPANY_NAME COMPANY_ADDRESS COMPANY_PHONE SALES_EMAIL SUPPORT_EMAIL PRIVACY_EMAIL LEGAL_DATE SITE_URL LOGIN_URL MEMBER_URL DEMO_TIMES
COPY . .
RUN node build.mjs --release

FROM node:22-alpine
WORKDIR /site
COPY --from=build /site/dist ./dist
COPY server ./server
ENV NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "server/index.mjs"]
