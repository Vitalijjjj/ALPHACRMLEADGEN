#!/usr/bin/env python3
# Сервер сповіщень для Viber на сервері: Viber показує сповіщення про нові повідомлення через D-Bus
# (org.freedesktop.Notifications). Цей процес займає це ім'я на приватній шині акаунта і віддає кожне сповіщення
# рядком JSON у stdout. Команда в stdin «invoke <id> <action>» — «клік» по сповіщенню (Viber відкриває той чат).
import json, sys, threading
import dbus, dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

DBusGMainLoop(set_as_default=True)
IFACE = 'org.freedesktop.Notifications'

class Server(dbus.service.Object):
    def __init__(self, bus):
        self.n = 0
        dbus.service.Object.__init__(self, dbus.service.BusName(IFACE, bus), '/org/freedesktop/Notifications')

    @dbus.service.method(IFACE, in_signature='susssasa{sv}i', out_signature='u')
    def Notify(self, app, replaces, icon, summary, body, actions, hints, timeout):
        self.n += 1
        nid = int(replaces) or self.n
        print(json.dumps({'id': nid, 'app': str(app), 'summary': str(summary), 'body': str(body), 'actions': [str(a) for a in actions]}, ensure_ascii=False), flush=True)
        return dbus.UInt32(nid)

    @dbus.service.method(IFACE, in_signature='', out_signature='as')
    def GetCapabilities(self):
        return ['body', 'actions', 'persistence']

    @dbus.service.method(IFACE, in_signature='u', out_signature='')
    def CloseNotification(self, nid):
        self.NotificationClosed(nid, 3)

    @dbus.service.method(IFACE, in_signature='', out_signature='ssss')
    def GetServerInformation(self):
        return ('crm-notify', 'crm', '1.0', '1.2')

    @dbus.service.signal(IFACE, signature='us')
    def ActionInvoked(self, nid, action): pass

    @dbus.service.signal(IFACE, signature='uu')
    def NotificationClosed(self, nid, reason): pass

srv = Server(dbus.SessionBus())

def commands():
    for line in sys.stdin:
        p = line.split()
        if len(p) == 3 and p[0] == 'invoke':
            GLib.idle_add(lambda a=p: (srv.ActionInvoked(dbus.UInt32(int(a[1])), a[2]), False)[1])
    GLib.idle_add(loop.quit)

loop = GLib.MainLoop()
threading.Thread(target=commands, daemon=True).start()
print(json.dumps({'ready': True}), flush=True)
loop.run()
