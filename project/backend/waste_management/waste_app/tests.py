from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from .models import CollectionPoint, ResidentReport, UserProfile


class UserProfileTests(TestCase):
    def test_new_user_gets_resident_profile(self):
        user = get_user_model().objects.create_user(
            username="new-resident",
            password="test-pass-123",
        )

        self.assertEqual(user.profile.role, UserProfile.Role.RESIDENT)


class FrontendDeliveryTests(TestCase):
    def test_root_serves_frontend_with_django_static_assets(self):
        response = self.client.get("/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertContains(response, "static/waste_app/styles.css")
        self.assertContains(response, "static/waste_app/app.js")


class AuthenticationAPITests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="resident",
            password="test-pass-123",
        )
        self.client = APIClient(enforce_csrf_checks=True)
        csrf_response = self.client.get("/api/auth/csrf/")
        self.csrf_token = csrf_response.json()["csrfToken"]

    def test_csrf_endpoint_sets_cookie_and_returns_token(self):
        self.assertTrue(self.client.cookies["csrftoken"].value)
        self.assertTrue(self.csrf_token)

    def test_login_requires_csrf_token(self):
        client = APIClient(enforce_csrf_checks=True)

        response = client.post(
            "/api/auth/login/",
            {"username": "resident", "password": "test-pass-123"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_login_returns_user_and_current_user_endpoint_confirms_session(self):
        response = self.client.post(
            "/api/auth/login/",
            {"username": "resident", "password": "test-pass-123"},
            format="json",
            HTTP_X_CSRFTOKEN=self.csrf_token,
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["user"]["role"], UserProfile.Role.RESIDENT)

        current_user_response = self.client.get("/api/auth/me/")

        self.assertEqual(current_user_response.status_code, status.HTTP_200_OK)
        self.assertTrue(current_user_response.json()["authenticated"])
        self.assertEqual(current_user_response.json()["username"], "resident")

    def test_invalid_credentials_are_rejected(self):
        response = self.client.post(
            "/api/auth/login/",
            {"username": "resident", "password": "wrong-password"},
            format="json",
            HTTP_X_CSRFTOKEN=self.csrf_token,
        )

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_logout_ends_session(self):
        self.client.post(
            "/api/auth/login/",
            {"username": "resident", "password": "test-pass-123"},
            format="json",
            HTTP_X_CSRFTOKEN=self.csrf_token,
        )
        logout_token = self.client.cookies["csrftoken"].value

        response = self.client.post(
            "/api/auth/logout/",
            format="json",
            HTTP_X_CSRFTOKEN=logout_token,
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        current_user_response = self.client.get("/api/auth/me/")
        self.assertEqual(current_user_response.status_code, status.HTTP_200_OK)
        self.assertFalse(current_user_response.json()["authenticated"])


class CollectionPointTests(TestCase):
    def test_new_point_has_expected_defaults(self):
        point = CollectionPoint.objects.create(name="Market Bin", area="Daraja Mbili")

        self.assertEqual(point.fill_percentage, 0)
        self.assertEqual(point.status, CollectionPoint.Status.PENDING)

    def test_fill_percentage_cannot_exceed_100(self):
        point = CollectionPoint(name="Market Bin", area="Daraja Mbili", fill_percentage=101)

        with self.assertRaises(ValidationError):
            point.full_clean()


class ResidentReportTests(TestCase):
    def test_new_report_is_open(self):
        user = get_user_model().objects.create_user(username="resident", password="test-pass-123")
        report = ResidentReport.objects.create(
            title="Overflowing bin",
            location="Daraja Mbili",
            reporter=user,
        )

        self.assertEqual(report.status, ResidentReport.Status.OPEN)


class CollectionPointAPITests(APITestCase):
    def test_list_only_returns_approved_points(self):
        approved = CollectionPoint.objects.create(
            name="Market Bin",
            area="Daraja Mbili",
            status=CollectionPoint.Status.APPROVED,
        )
        CollectionPoint.objects.create(name="Proposed Bin", area="Nyakoe")

        response = self.client.get("/api/collection-points/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["id"], approved.id)


class CollectionPointManagementAPITests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.county = user_model.objects.create_user(
            username="county",
            password="test-pass-123",
        )
        self.county.profile.role = UserProfile.Role.COUNTY
        self.county.profile.save(update_fields=("role",))
        self.driver = user_model.objects.create_user(
            username="driver",
            password="test-pass-123",
        )
        self.driver.profile.role = UserProfile.Role.DRIVER
        self.driver.profile.save(update_fields=("role",))
        self.point = CollectionPoint.objects.create(
            name="Market Bin",
            area="Daraja Mbili",
            status=CollectionPoint.Status.APPROVED,
        )
        self.client.force_authenticate(user=self.county)

    def test_county_user_can_create_and_approve_a_point(self):
        created = self.client.post(
            "/api/collection-points/",
            {"name": "New Point", "area": "Nyakoe"},
            format="json",
        )

        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        point_id = created.data["id"]
        self.assertEqual(created.data["status"], CollectionPoint.Status.PENDING)

        approved = self.client.post(
            f"/api/collection-points/{point_id}/approve/",
            {},
            format="json",
        )

        self.assertEqual(approved.status_code, status.HTTP_200_OK)
        self.assertEqual(approved.data["status"], CollectionPoint.Status.APPROVED)

    def test_county_user_can_assign_only_an_active_driver(self):
        response = self.client.patch(
            f"/api/collection-points/{self.point.id}/assign/",
            {"assigned_driver": self.driver.id},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["assigned_driver"], self.driver.id)

    def test_resident_cannot_approve_collection_point(self):
        resident = get_user_model().objects.create_user(
            username="resident",
            password="test-pass-123",
        )
        self.client.force_authenticate(user=resident)

        response = self.client.post(
            f"/api/collection-points/{self.point.id}/approve/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class ResidentReportAPITests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.resident = user_model.objects.create_user(
            username="resident",
            password="test-pass-123",
        )
        self.other_resident = user_model.objects.create_user(
            username="other-resident",
            password="test-pass-123",
        )
        self.point = CollectionPoint.objects.create(
            name="Market Bin",
            area="Daraja Mbili",
            status=CollectionPoint.Status.APPROVED,
        )

    def test_anonymous_user_cannot_submit_report(self):
        response = self.client.post(
            "/api/reports/",
            {"title": "Overflowing bin", "location": "Daraja Mbili"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_resident_can_submit_report_and_update_point_fill(self):
        self.client.force_authenticate(user=self.resident)

        response = self.client.post(
            "/api/reports/",
            {
                "title": "Overflowing bin",
                "location": "Daraja Mbili",
                "description": "Waste is spilling out.",
                "reported_fill_percentage": 80,
                "collection_point": self.point.id,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        report = ResidentReport.objects.get()
        self.assertEqual(report.reporter, self.resident)
        self.assertEqual(report.status, ResidentReport.Status.OPEN)
        self.point.refresh_from_db()
        self.assertEqual(self.point.fill_percentage, 80)

    def test_report_fill_percentage_above_100_is_rejected(self):
        self.client.force_authenticate(user=self.resident)

        response = self.client.post(
            "/api/reports/",
            {
                "title": "Overflowing bin",
                "location": "Daraja Mbili",
                "reported_fill_percentage": 101,
                "collection_point": self.point.id,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(ResidentReport.objects.exists())

    def test_resident_only_sees_their_own_reports(self):
        ResidentReport.objects.create(
            title="My report",
            location="Daraja Mbili",
            reporter=self.resident,
        )
        ResidentReport.objects.create(
            title="Someone else's report",
            location="Nyakoe",
            reporter=self.other_resident,
        )
        self.client.force_authenticate(user=self.resident)

        response = self.client.get("/api/reports/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["title"], "My report")

    def test_driver_can_see_all_reports(self):
        ResidentReport.objects.create(
            title="Resident report",
            location="Daraja Mbili",
            reporter=self.resident,
        )
        ResidentReport.objects.create(
            title="Another report",
            location="Nyakoe",
            reporter=self.other_resident,
        )
        self.other_resident.profile.role = UserProfile.Role.DRIVER
        self.other_resident.profile.save(update_fields=("role",))
        self.client.force_authenticate(user=self.other_resident)

        response = self.client.get("/api/reports/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 2)

    def test_driver_can_resolve_a_report(self):
        report = ResidentReport.objects.create(
            title="Overflowing bin",
            location="Daraja Mbili",
            reporter=self.resident,
        )
        self.other_resident.profile.role = UserProfile.Role.DRIVER
        self.other_resident.profile.save(update_fields=("role",))
        self.client.force_authenticate(user=self.other_resident)

        response = self.client.post(
            f"/api/reports/{report.id}/resolve/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        report.refresh_from_db()
        self.assertEqual(report.status, ResidentReport.Status.RESOLVED)

    def test_driver_collection_resets_point_and_resolves_linked_reports(self):
        report = ResidentReport.objects.create(
            title="Overflowing bin",
            location=self.point.name,
            collection_point=self.point,
            reporter=self.resident,
        )
        self.point.fill_percentage = 80
        self.point.save(update_fields=("fill_percentage",))
        self.other_resident.profile.role = UserProfile.Role.DRIVER
        self.other_resident.profile.save(update_fields=("role",))
        self.client.force_authenticate(user=self.other_resident)

        response = self.client.post(
            f"/api/collection-points/{self.point.id}/collect/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["resolved_reports"], 1)
        self.point.refresh_from_db()
        report.refresh_from_db()
        self.assertEqual(self.point.fill_percentage, 0)
        self.assertEqual(report.status, ResidentReport.Status.RESOLVED)


class SystemUserAPITests(APITestCase):
    def setUp(self):
        self.system_user = get_user_model().objects.create_user(
            username="system",
            password="test-pass-123",
        )
        self.system_user.profile.role = UserProfile.Role.SYSTEM
        self.system_user.profile.save(update_fields=("role",))
        self.client.force_authenticate(user=self.system_user)

    def test_system_admin_can_create_account_with_role(self):
        response = self.client.post(
            "/api/users/",
            {
                "name": "New Driver",
                "username": "new-driver",
                "password": "Test-Only_9f72!Secure",
                "role": UserProfile.Role.DRIVER,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        user = get_user_model().objects.get(username="new-driver")
        self.assertTrue(user.check_password("Test-Only_9f72!Secure"))
        self.assertEqual(user.profile.role, UserProfile.Role.DRIVER)

    def test_system_admin_can_deactivate_account(self):
        user = get_user_model().objects.create_user(
            username="resident",
            password="test-pass-123",
        )

        response = self.client.delete(f"/api/users/{user.id}/")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        user.refresh_from_db()
        self.assertFalse(user.is_active)

    def test_changing_own_password_keeps_session_authenticated(self):
        client = APIClient()
        client.login(username="system", password="test-pass-123")

        response = client.post(
            f"/api/users/{self.system_user.id}/password/",
            {"password": "New-Test-Pass_829!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        current_user = client.get("/api/auth/me/")
        self.assertTrue(current_user.json()["authenticated"])
