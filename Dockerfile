FROM node:26.15.1-alpine3.25 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src ./src
RUN npm run build

# The final image has Node.js, one JavaScript file and the page. No npm packages, no source code.
FROM node:26.15.1-alpine3.25
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/dist/server.cjs ./
COPY web ./web
USER node
EXPOSE 8787
CMD ["node", "server.cjs"]
