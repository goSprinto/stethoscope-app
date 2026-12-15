// Prints "<pid> <uid> <executable path>" for the process holding the client end of an established
// loopback TCP connection to this machine's 127.0.0.1:<server port> from 127.0.0.1:<client port>.
// Used by src/lib/callerProcess.js to find who called the local API.
//
//   caller-process <client port> <server port>
//
// Exit 0: found. 1: no such connection visible to this user. 2: bad arguments. 3: more than one
// process holds that socket, so its caller can't be named.
//
// Only processes this user may inspect are seen: another user's sockets are invisible without root,
// which the caller treats as unknown and refuses.
//
// Build (universal, macOS 13+): see build.sh beside this file.
#include <arpa/inet.h>
#include <errno.h>
#include <libproc.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc_info.h>

static int parse_port(const char *text) {
  char *end = NULL;
  errno = 0;
  long value = strtol(text, &end, 10);
  if (errno != 0 || end == text || *end != '\0' || value < 1 || value > 65535) return -1;
  return (int)value;
}

static int is_loopback_v4(const struct in_sockinfo *in) {
  if (!(in->insi_vflag & INI_IPV4)) return 0;
  in_addr_t loopback = htonl(INADDR_LOOPBACK);
  return in->insi_laddr.ina_46.i46a_addr4.s_addr == loopback && in->insi_faddr.ina_46.i46a_addr4.s_addr == loopback;
}

// 1 when pid holds a TCP socket from 127.0.0.1:client_port to 127.0.0.1:server_port, established.
static int holds_connection(pid_t pid, int client_port, int server_port) {
  int size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, NULL, 0);
  if (size <= 0) return 0;
  struct proc_fdinfo *fds = malloc((size_t)size);
  if (!fds) return 0;
  size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fds, size);
  int count = size > 0 ? size / (int)PROC_PIDLISTFD_SIZE : 0;
  int found = 0;
  for (int i = 0; i < count && !found; i++) {
    if (fds[i].proc_fdtype != PROX_FDTYPE_SOCKET) continue;
    struct socket_fdinfo info;
    if (proc_pidfdinfo(pid, fds[i].proc_fd, PROC_PIDFDSOCKETINFO, &info, sizeof info) != sizeof info) continue;
    if (info.psi.soi_kind != SOCKINFO_TCP) continue;
    const struct tcp_sockinfo *tcp = &info.psi.soi_proto.pri_tcp;
    if (tcp->tcpsi_state != TSI_S_ESTABLISHED) continue;
    const struct in_sockinfo *in = &tcp->tcpsi_ini;
    if (ntohs((unsigned short)in->insi_lport) != client_port || ntohs((unsigned short)in->insi_fport) != server_port) continue;
    found = is_loopback_v4(in);
  }
  free(fds);
  return found;
}

int main(int argc, char **argv) {
  if (argc != 3) return 2;
  int client_port = parse_port(argv[1]);
  int server_port = parse_port(argv[2]);
  if (client_port < 0 || server_port < 0) return 2;

  int bytes = proc_listpids(PROC_ALL_PIDS, 0, NULL, 0);
  if (bytes <= 0) return 1;
  // Room for processes started between the two calls.
  bytes += 64 * (int)sizeof(pid_t);
  pid_t *pids = malloc((size_t)bytes);
  if (!pids) return 1;
  bytes = proc_listpids(PROC_ALL_PIDS, 0, pids, bytes);
  int count = bytes > 0 ? bytes / (int)sizeof(pid_t) : 0;

  pid_t match = 0;
  int matches = 0;
  for (int i = 0; i < count; i++) {
    if (pids[i] <= 0 || pids[i] == match) continue;
    if (holds_connection(pids[i], client_port, server_port)) {
      match = pids[i];
      matches++;
    }
  }
  free(pids);
  if (matches == 0) return 1;
  // A socket inherited across fork is held by both processes: neither can be named as the caller.
  if (matches > 1) return 3;

  struct proc_bsdinfo bsd;
  if (proc_pidinfo(match, PROC_PIDTBSDINFO, 0, &bsd, sizeof bsd) != sizeof bsd) return 1;
  char path[PROC_PIDPATHINFO_MAXSIZE];
  if (proc_pidpath(match, path, sizeof path) <= 0) return 1;
  printf("%d %u %s\n", (int)match, (unsigned)bsd.pbi_uid, path);
  return 0;
}
