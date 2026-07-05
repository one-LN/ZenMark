FROM node:22-alpine
WORKDIR /app
# sharp 依赖 (libvips)
RUN apk add --no-cache \
    vips-dev \
    && rm -rf /var/cache/apk/*
RUN npm config set registry https://registry.npmmirror.com
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /app/data /app/public/covers /app/public/icons /app/public/backgrounds
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://localhost:8080/api/auth/status || exit 1
CMD ["node", "server.js"]
