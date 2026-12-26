# Local FTPS server (vsftpd, explicit TLS) standing in for the Hostinger FTP account in scripts/kp-e2e-docker.sh. Test only.
FROM alpine:3.20
RUN apk add --no-cache vsftpd
COPY vsftpd.conf /etc/vsftpd/vsftpd.conf
COPY entry.sh /entry.sh
RUN chmod +x /entry.sh
EXPOSE 21 21100-21110
ENTRYPOINT ["/entry.sh"]
