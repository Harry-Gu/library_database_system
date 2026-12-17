FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
# 无环境变量时也能启动课程演示；Compose 或正式平台必须覆盖这两个值。
ENV NODE_ENV=production \
    APP_ID=library-seat-system \
    APP_SECRET=local-demo-only-not-for-production
WORKDIR /app
COPY --from=build /app/dist ./dist
EXPOSE 3000
CMD ["node", "dist/boot.js"]
