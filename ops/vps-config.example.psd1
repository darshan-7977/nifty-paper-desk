@{
    HostName = 'YOUR_VPS_IP_OR_HOSTNAME'
    UserName = 'root'
    SshPort = 22

    # Set the private key path. Use '' for password or SSH-agent login.
    IdentityFile = '~/.ssh/YOUR_PRIVATE_KEY'

    AdminPort = 8766
    MonitorUrl = 'https://YOUR-ASSIGNED-NGROK-DOMAIN'

    # Use '' for Documents\PaperDeskBackups.
    BackupDirectory = ''
}
