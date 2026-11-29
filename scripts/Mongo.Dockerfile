FROM mongo:7.0
COPY mongo-entrypoint.sh mongo-bootstrap.js /opt/thinq/
ENTRYPOINT ["sh", "/opt/thinq/mongo-entrypoint.sh"]
