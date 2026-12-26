#!/bin/sh
# FTP user «kp» whose home (= chroot) is the mounted КП folder, like a Hostinger FTP account limited to public_html/kp
set -e
adduser -D -h /home/kp -u "${FTP_UID:-1000}" kp 2>/dev/null || true
echo "kp:$FTP_PASSWORD" | chpasswd
chown kp /home/kp
exec vsftpd /etc/vsftpd/vsftpd.conf
