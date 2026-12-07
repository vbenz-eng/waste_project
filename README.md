# Kisii Clean City

A waste-management prototype for Kisii Town. The vanilla HTML, CSS and JavaScript frontend is served by Django and uses the Django API for authentication, accounts, collection points and resident reports.

## Run locally

From the backend project directory:

```powershell
Set-Location "backend\waste_management"
python -m pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

Open `http://127.0.0.1:8000/` to use the app. The template is in `waste_app\templates\waste_app\`; CSS and JavaScript are in `waste_app\static\waste_app\`. Do not open the template directly: the page needs to share Django's origin for session cookies and CSRF protection.

Create a Django superuser with `python manage.py createsuperuser` if you do not already have one. Superusers enter the System Admin workspace. Use Django Admin at `http://127.0.0.1:8000/admin/` to set profile roles or add collection points. The system admin UI can also create role-based accounts. New normal users default to Resident.

## Main workflows

- Residents browse collection points and submit dumping or overflowing-bin reports.
- When reporting a collection point, residents select a fill estimate: overflowing sets it to 80%, about half full to 50%, and empty/less than half to an estimated 25% (within the 50% or less range).
- Drivers see a route prioritized by open resident reports and bin fill levels, review simulated road conditions, and mark bins collected. Collection resets the fill level and resolves reports for that location, changing its route priority.
- County Admins propose and approve collection points, assign drivers and review reports.
- System Admins create and deactivate accounts, change passwords, and assign application roles.

## API summary

- Session login/logout: `/api/auth/login/`, `/api/auth/logout/`, and `/api/auth/me/`.
- Collection points: list/create at `/api/collection-points/`; approve, reject, assign, and collect through the corresponding point action routes.
- Reports: list/create at `/api/reports/`; resolve at `/api/reports/<id>/resolve/`.
- System account management: `/api/users/` and its password/deactivation routes.
- Run backend tests from `backend\waste_management` with `python manage.py test waste_app`.

## Prototype limitations

Traffic and weather remain simulated, and there is no live map/GPS, IoT, SMS or real-time integration. The committed Django key is a development-only fallback. Set a private `DJANGO_SECRET_KEY` environment variable and configure HTTPS, allowed hosts, and secure cookies before deployment.
