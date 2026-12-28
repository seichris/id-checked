FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
RUN mkdir /data && chown node /data
USER node
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/data/id-checked.db
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
