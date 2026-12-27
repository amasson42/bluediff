# Bluediff: add these lines to /etc/gitlab/gitlab.rb, then run "gitlab-ctl reconfigure" and "gitlab-ctl restart".
# If your file already sets one of these options, add the value to the one you have.
nginx['custom_gitlab_server_config'] = "location ^~ /-/bluediff/ { alias /etc/gitlab/bluediff/; }"
gitlab_rails['custom_html_header_tags'] = '<script type="module" src="/-/bluediff/bluediff.js?v=0.1.0"></script>'
