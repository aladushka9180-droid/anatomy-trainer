"""Anonymous synthetic in-memory origin. No files, credentials, proxy or egress."""
import http.server,threading,signal
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        port=self.server.server_port
        routes={5000:{'/status':b'ok'},9999:{'/health':b'ok'},3001:{'/ready':b'ok'}}
        for i in range(6):
            routes[5000]['/object/b/item'+str(i)+'?versionId='+str(i)]=('sample'+str(i)).encode()
        body=routes[port].get(self.path)
        if body is None or self.client_address[0]!='127.0.0.1':
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
for port in (5000,9999,3001):
    httpd=http.server.HTTPServer(('127.0.0.1',port),Handler)
    threading.Thread(target=httpd.serve_forever,daemon=True).start()
signal.pause()
