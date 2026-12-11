# The session's desktop from logind, for when the agent's own environment has
# none of the XDG desktop variables (e.g. started by a systemd user unit).
tryExec loginctl show-session auto --property=Desktop --value
save session.desktop
