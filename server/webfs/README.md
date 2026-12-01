The build copies the web front end here (index.html, styles.css, dist/) so it
is embedded in the qthclock binary, e.g. the Windows qthclock.exe:

    make embed      # or: rm -rf server/webfs/web && cp -r web server/webfs/web

Only this README is committed; the copy is ignored by git. A binary built
without it still works when a web/ folder sits next to it (development,
Docker).
