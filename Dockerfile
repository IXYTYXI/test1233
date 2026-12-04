FROM node:24-alpine
WORKDIR /app
COPY server.mjs ./
COPY public/ ./public/
ENV PORT=8080
USER 65532:65532
EXPOSE 8080
CMD ["node", "server.mjs"]
