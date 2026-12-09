# Paper Desk VPS launchers

Double-click **Paper Desk VPS.cmd** from Windows. The first run creates and opens the ignored local file `vps-config.psd1`. Replace the examples with your VPS host, SSH username, key path and HTTPS monitor URL. Leave `IdentityFile` empty to use password or SSH-agent authentication. Set `SshPort` or `AdminPort` only if you changed those ports. The default download location is `Documents\PaperDeskBackups`.

The config holds a key path, not the contents of the key. Use the normal SSH login prompt and use the admin page to paste Dhan tokens. The scripts never need Dhan tokens, the ngrok token, or the monitor password. Keep your private configuration and downloaded archives outside Git.

The menu opens SSH or the admin tunnel, opens the monitor, checks status, downloads one session or all dated folders, deploys a fast-forward update, and stops or starts this project's Compose service and ngrok service. Apply updates and stop the worker after open positions have closed. Downloads copy files without removing any VPS data.

**Remove Paper Desk VPS.cmd** is separate. It checks that the VPS has the documented Paper Desk repository and tunnel, asks for the exact host confirmation, stops the desk, and downloads a checksum-verified archive before deleting deployment files. It retains the local archive and Docker image. If a backup or verification step fails, the desk may be stopped but deployment files stay in place. Use menu option 8 to resume it if needed.

These scripts target the documented layout under `/opt/nifty-paper-desk`, the separate `nifty-paper-ngrok.service` service, and the `nifty-paper-desk` Compose project. Edit the scripts before using a different server layout.
