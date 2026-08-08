FROM php:8.2-apache

# Copy app
COPY . /var/www/html/

# Ensure upload directories exist and are writable
RUN mkdir -p /var/www/html/image /var/www/html/nid \
    && chown -R www-data:www-data /var/www/html/image /var/www/html/nid \
    && a2enmod rewrite

EXPOSE 80

CMD ["apache2-foreground"]
