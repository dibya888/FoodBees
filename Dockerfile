FROM php:8.2-apache

# Install MySQL/MariaDB support for PHP
RUN docker-php-ext-install mysqli

# Enable Apache URL rewriting
RUN a2enmod rewrite

# Copy application files
COPY . /var/www/html/

# Create upload directories and set permissions
RUN mkdir -p /var/www/html/image /var/www/html/nid \
    && chown -R www-data:www-data /var/www/html/image /var/www/html/nid

EXPOSE 80

CMD ["apache2-foreground"]